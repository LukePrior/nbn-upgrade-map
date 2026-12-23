import difflib
import logging
import re
import threading
import time
import urllib.parse

import diskcache
import requests
from requests.adapters import HTTPAdapter
from requests.packages.urllib3.util.retry import Retry

# 1GB LRU cache of gnaf_pid->loc_id and loc_id->details
CACHE = diskcache.Cache("cache")

# words that label the number after them as a lot/unit/level rather than the street number
# (GNAF: "UNIT 4, 31 SMITH STREET", "LOT 41 WIDE BAY HIGHWAY"; NBN: "Unit 4 31 Smith St", "Fcty 2 208 ...")
LOT_WORDS = {"lot"}
LEVEL_WORDS = {"l", "level", "lvl", "floor", "fl"}
SUB_WORDS = {
    "unit", "u", "apt", "apartment", "flat", "shop", "suite", "ste", "fcty", "factory", "hse", "house", "bldg",
    "building", "ctge", "cottage", "villa", "townhouse", "th", "office", "room", "kiosk", "shed", "site", "warehouse",
}  # fmt: skip
POSTCODE_RE = re.compile(r"\s+\d{4}$")  # the postcode at the end of a GNAF address


def address_numbers(text: str) -> dict[str, set[str]]:
    """Return the numbers in an address, grouped as {"lot": ..., "sub": ..., "level": ..., "street": ...}."""
    numbers = {"lot": set(), "sub": set(), "level": set(), "street": set()}
    for part in text.lower().split(","):  # a comma ends a label: "Canobolas Cottage, 463 Canobolas Rd"
        previous = None
        for token in re.findall(r"[a-z0-9]+", part):
            if any(c.isdigit() for c in token):
                if previous in LOT_WORDS:
                    numbers["lot"].add(token)
                elif previous in SUB_WORDS:
                    numbers["sub"].add(token)
                elif previous in LEVEL_WORDS:
                    numbers["level"].add(token)
                else:
                    numbers["street"].add(token)
            previous = token
    return numbers


def street_name_word(address: str) -> str | None:
    """Return the first word of the street name of a GNAF address ("23 LEAWARRA AVENUE BARRACK HEIGHTS" -> leawarra)."""
    tokens = re.findall(r"[a-z0-9]+", address.lower())
    last_number = max((i for i, t in enumerate(tokens) if any(c.isdigit() for c in t)), default=None)
    if last_number is None or last_number + 1 >= len(tokens):
        return None
    return tokens[last_number + 1]


def numbers_match(address: str, suggestion: str) -> bool:
    """Return True if the NBN suggestion is plausibly the GNAF address: same street name and lot/unit/street numbers.

    Street numbers must be present exactly (so "8" is not "81" and "23" is not "Lot 23 85"), but a range may cover
    them ("22" matches "22-24"); a suggestion may carry numbers the address lacks ("Lot 394 24 Drummond Dr" for
    "24 DRUMMOND DRIVE"). Level numbers are ignored: GNAF addresses don't have them."""
    street = POSTCODE_RE.sub("", address)
    wanted, got = address_numbers(street), address_numbers(suggestion)
    if not (wanted["street"] <= got["street"] and wanted["lot"] <= got["lot"] and wanted["sub"] <= got["sub"]):
        return False
    name_word = street_name_word(street)
    if name_word is None:
        return True
    # tolerate GNAF/NBN spelling variants such as JENSENS/Jensen, MURPHY/Murphys and HUNTER/Huntersvale
    stem = name_word[:4] if len(name_word) >= 4 else name_word
    return any(
        word == name_word
        or (len(name_word) >= 4 and word.startswith(stem) and (word in name_word or name_word in word))
        for word in re.findall(r"[a-z0-9]+", suggestion.lower())
    )


def suggestion_rank(address: str, suggestion: str) -> tuple:
    """Sort key for suggestions that pass numbers_match: exact numbers, then same locality, then text similarity."""
    street = POSTCODE_RE.sub("", address)
    wanted, got = address_numbers(street), address_numbers(suggestion)
    exact = all(wanted[k] == got[k] for k in ("lot", "sub", "street"))
    # NBN suggestions look like "<street address>, <Locality>, <STATE>" or "..., <Locality> <STATE> <pc>, Australia"
    parts = [p.strip() for p in suggestion.split(",")]
    locality = (
        parts[-2]
        if len(parts) >= 3 and parts[-1].isalpha() and len(parts[-1]) <= 3
        else parts[1] if len(parts) > 1 else ""
    )
    locality = re.sub(r"\s+[A-Z]{2,3}\s+\d{4}$", "", locality).lower()
    same_locality = bool(locality) and f" {locality} " in f" {street.lower()} "
    return exact, same_locality, difflib.SequenceMatcher(None, address.lower(), suggestion.lower()).ratio()


class RateLimiter:
    """Paces requests to one NBN endpoint across all threads, and pauses them all while NBN is blocking us.

    NBN answers 403 to everything on an endpoint once an IP address has used up its requests for a 5 minute window, and
    lifts the block by itself when the window has passed (so a block can last up to about 5 minutes)."""

    def __init__(self, per_second: float, pause: float = 30, max_block: float = 600):
        self.interval = 1 / per_second
        self.pause = pause  # seconds to stop sending requests for after a 403
        self.max_block = max_block  # seconds of 403s after which it is treated as an outage, not a rate limit
        self._lock = threading.Lock()
        self._next_slot = 0.0
        self._resume_at = 0.0
        self._blocked_since = None
        self._last_blocked = 0.0
        self.answered_count = 0  # responses other than 403

    def wait(self):
        """Sleep until this thread may send a request."""
        while True:
            with self._lock:
                now = time.monotonic()
                if now >= self._resume_at:
                    slot = max(now, self._next_slot)
                    self._next_slot = slot + self.interval
                    delay = slot - now
                    break
                delay = self._resume_at - now
            time.sleep(delay)
        time.sleep(delay)

    def answered(self):
        """Record a response other than 403 (even an error such as 404), i.e. NBN is not blocking us."""
        with self._lock:
            self._blocked_since = None
            self.answered_count += 1

    def blocked(self) -> bool:
        """Record a 403 and pause all threads. Returns False if the block has lasted too long to keep waiting."""
        with self._lock:
            now = time.monotonic()
            # a retry can end in a timeout rather than a response, so also forget a block that was not seen again
            if self._blocked_since is None or now - self._last_blocked > self.pause * 4:
                self._blocked_since = now
                logging.warning("NBN API is refusing requests (403), pausing for %d seconds", self.pause)
            self._last_blocked = now
            if now - self._blocked_since >= self.max_block:
                return False
            self._resume_at = now + self.pause
            return True


class NBNApi:
    """Interacts with NBN's unofficial API."""

    LOOKUP_URL = "https://places.nbnco.net.au/places/v1/autocomplete?query="
    DETAIL_URL = "https://places.nbnco.net.au/places/v2/details/"
    HEADERS = {"referer": "https://www.nbnco.com.au/"}
    # (connect, read) seconds: without a timeout a stalled connection can hang a worker thread indefinitely
    TIMEOUT = (10, 30)
    # Shared by all threads (each has its own NBNApi). The details limit measured in Dec 2026 is 4,500 requests per
    # 5 minutes (15/second); 13/second is 3,900. The lookup limit has not been measured, so it uses the same pace.
    LOOKUP_LIMITER = RateLimiter(per_second=13)
    DETAIL_LIMITER = RateLimiter(per_second=13)
    # Retries of a request refused while others were answered, i.e. NBN is refusing that address, not blocking us. More
    # than one, as requests already in flight when a real block starts can still be answered.
    MAX_REFUSED_RETRIES = 3

    def __init__(self):
        self.session = requests.Session()
        # Both API URLs are https://, so the retry adapter must be mounted there (it was previously only on http://,
        # which meant no request was ever retried). Retry transient connection errors and 429/5xx with backoff.
        retry = Retry(total=3, backoff_factor=1, status_forcelist=(429, 500, 502, 503, 504))
        self.session.mount("https://", HTTPAdapter(max_retries=retry))

    def close(self):
        """Close the cache."""
        # TODO Each thread that accesses a cache should also call close on the cache.
        CACHE.close()

    def get_nbn_data_json(self, url) -> dict:
        """Gets a JSON response from a URL, waiting and trying again if NBN's rate limit (a 403) is hit."""
        limiter = self.DETAIL_LIMITER if url.startswith(self.DETAIL_URL) else self.LOOKUP_LIMITER
        refused_retries = 0
        answered_count = None  # the limiter's count at this request's previous 403
        while True:
            limiter.wait()
            r = self.session.get(url, headers=self.HEADERS, timeout=self.TIMEOUT)
            try:
                r.raise_for_status()
            except requests.exceptions.HTTPError as err:
                if err.response is None or err.response.status_code != 403:
                    limiter.answered()
                    raise
                if answered_count is not None and limiter.answered_count != answered_count:
                    refused_retries += 1
                answered_count = limiter.answered_count
                if refused_retries >= self.MAX_REFUSED_RETRIES or not limiter.blocked():
                    raise
                continue
            limiter.answered()
            return r.json()

    def get_nbn_loc_id(self, key: str, address: str, refresh: bool = False) -> str:
        """Return the NBN locID for the provided address, or None if there was an error.

        With refresh=True the cached locID is ignored and looked up again (NBN sometimes retires a locID)."""
        if key in CACHE and not refresh:
            return CACHE[key]
        result = self.get_nbn_data_json(self.LOOKUP_URL + urllib.parse.quote(address))
        suggestions = result.get("suggestions", [])
        suggestions = [s for s in suggestions if "id" in s and s["id"].startswith("LOC")]
        # NBN's autocomplete returns nearby properties too (e.g. "LOT 41 WIDE BAY HIGHWAY KINBOMBI" gives only
        # "Lot 893 4150 Wide Bay Hwy, Cinnabar"), so only accept a suggestion whose numbers match the address
        suggestions = [s for s in suggestions if numbers_match(address, s["formattedAddress"])]
        suggestions = sorted(suggestions, key=lambda s: suggestion_rank(address, s["formattedAddress"]), reverse=True)
        if suggestions:
            loc_id = suggestions[0]["id"]
            CACHE[key] = loc_id  # cache indefinitely
            return loc_id
        else:
            # In future use the NBN Nearby API with lat/long to get suggestions.
            logging.warning("No valid suggestions for %s", address)

    def get_nbn_loc_details(self, place_id: str) -> dict:
        """Return the NBN details for the provided id, or None if there was an error."""
        if place_id in CACHE:
            return CACHE[place_id]
        if not place_id.startswith("LOC"):
            raise ValueError(f"Invalid place_id: {place_id}")
        details = self.get_nbn_data_json(self.DETAIL_URL + place_id)
        CACHE.set(place_id, details, expire=60 * 60 * 24 * 7)  # cache for 7 days
        return details
