import difflib
import logging
import math
import re
import threading
import time
import urllib.parse
from collections import Counter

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
    "unit", "u", "apt", "apartment", "flat", "shop", "suite", "ste", "se", "fcty", "factory", "hse", "house", "bldg",
    "building", "ctge", "cottage", "villa", "vlla", "townhouse", "tnhs", "th", "duplex", "dup", "studio", "stu",
    "penthouse", "office", "room", "kiosk", "shed", "site", "warehouse", "tenancy", "tncy", "maisonette", "tower",
}  # fmt: skip
# numbered separately from the units in the same building: "CARSPACE 59" is not "Unit 59"
STORAGE_WORDS = {"carspace", "carpark", "parking", "garage", "store", "boatshed", "marine", "berth", "stall"}
# G-NAF unit types that NBN usually calls "Unit"
UNIT_ALIASES_RE = re.compile(r"^(VILLA|TOWNHOUSE|APARTMENT|FLAT|DUPLEX|PENTHOUSE)(?= \S+, )")
LEVEL_RE = re.compile(r"\b(LEVEL|FLOOR|BASEMENT|GROUND|MEZZANINE)\b[^,]*, ")
# The postcode at the end of a GNAF address. The DB has it as a number, so NT ones have 3 digits: 800 is 0800.
POSTCODE_RE = re.compile(r"\s+(\d{3,4}|None)$")
# the end of an NBN address: "..., Bertram, WA", "..., Berwick VIC 3806, Australia" or "... SAWTELL NSW 2452 Australia"
NBN_ENDING_RE = re.compile(r"(,? (ACT|NSW|NT|OT|QLD|SA|TAS|VIC|WA))?( \d{4})?(,? Australia)?$", re.IGNORECASE)

STREET_TYPES = {
    "approach": "app", "avenue": "av", "boulevard": "bvd", "circle": "cir", "circuit": "cct", "close": "cl",
    "court": "ct", "crescent": "cr", "drive": "dr", "esplanade": "esp", "grove": "gr", "highway": "hwy",
    "lane": "lane", "loop": "loop", "parade": "pde", "place": "pl", "road": "rd", "square": "sq", "street": "st",
    "terrace": "tce", "way": "way",
}  # fmt: skip
STREET_TYPE_WORDS = STREET_TYPES.keys() | set(STREET_TYPES.values())
# first words of street names that are too common, or written in too many ways, to identify the street
VAGUE_STREET_WORDS = {"the", "saint", "st", "mount", "mt"}

# How well the NBN record stored for an address fits it (the "match" property in the results)
MATCH_EXACT = "exact"  # same street number, unit and lot
MATCH_BUILDING = "building"  # same street number, but the whole building or another unit in it
MATCH_OTHER = "other"  # another property
# Set by main.py when NBN has no record of the address itself. These have no locID.
MATCH_ENTRY = "building-entry"  # the address is a building whose units are listed separately, so it is not a home
MATCH_NEARBY = "nearby"  # it shows what all of the nearest homes have
MATCH_UNKNOWN = "unknown"  # nothing is known about this address

# How far (in metres) NBN's position for a property can be from ours. In 296 matches checked by hand in Dec 2026, 95%
# were within 110m and the furthest was 2,026m (a farm). Every match further than that was another property.
MAX_DISTANCE = 5000
# If NBN puts it in another suburb: the same street name and number can exist in both
MAX_DISTANCE_OTHER_SUBURB = 500
# ... but with the same postcode it is usually one property on the boundary (155 Flagstone Creek Rd, Helidon)
MAX_DISTANCE_SAME_POSTCODE = 1500
# "LOT 3 GREENVIEW ROAD" with no street number: a road can have several lots 3 (NBN's two are 1,706m and 1,926m away)
MAX_DISTANCE_LOT = 300
# Most roads have a lot 2, but few have two lots 86, and those are rural blocks whose position can be anywhere on them
MAX_DISTANCE_HIGH_LOT = 1000
MIN_HIGH_LOT = 10
# NBN's search returns at most this many suggestions
MAX_SUGGESTIONS = 5
# After this many units of a building were not found, and fewer were, the others are only searched for once each. NBN
# lists none of the 379 sites of one caravan park, for example.
MAX_THOROUGH_MISSES = 5


def address_numbers(text: str) -> dict[str, set[str]]:
    """Return the numbers in an address, as {"lot": ..., "sub": ..., "storage": ..., "level": ..., "street": ...}.

    A street number range is kept as one item, such as "22-24"."""
    numbers = {"lot": set(), "sub": set(), "storage": set(), "level": set(), "street": set()}
    labels = {"lot": LOT_WORDS, "sub": SUB_WORDS, "storage": STORAGE_WORDS, "level": LEVEL_WORDS}
    last_sub = None
    for part in text.lower().split(","):  # a comma ends a label: "Canobolas Cottage, 463 Canobolas Rd"
        kind = None
        for token in re.findall(r"\d+[a-z]*-\d+[a-z]*|[a-z0-9]+", part):
            is_number = any(c.isdigit() for c in token)
            if kind and (is_number or (len(token) == 1 and kind != "level")):  # "Unit B 116 Smith St"
                numbers[kind].add(token)
                if kind == "sub" and is_number:
                    last_sub = token
            elif is_number:
                numbers["street"].add(token)
            kind = next((k for k, words in labels.items() if token in words), None)
    if last_sub and not numbers["street"] and not numbers["lot"]:
        numbers["sub"].remove(last_sub)  # NBN's "TIERVIEW COTTAGE 125 EMU BAY RD" is at number 125
        numbers["street"].add(last_sub)
    return numbers


def same_street_number(wanted: str, got: str) -> bool:
    """Return True if two street numbers or ranges can be the same property: 22 and 22-24, or 11-15 and 13-15.

    A number inside a range must be on the same side of the street (both odd or both even)."""
    if wanted == got:
        return True
    ends, other_ends = wanted.split("-"), got.split("-")
    if set(ends) & set(other_ends):
        return True
    if len(ends) == len(other_ends):
        return False
    (number,), (low, high) = sorted((ends, other_ends), key=len)
    if not (number.isdigit() and low.isdigit() and high.isdigit()):
        return False
    return int(low) <= int(number) <= int(high) and int(number) % 2 == int(low) % 2


def street_words(address: str) -> list[str]:
    """Return the words after the street number of a GNAF address without postcode: the street name, then the suburb."""
    words = []
    for token in re.findall(r"[a-z0-9]+", address.lower().replace("'", "")):
        if any(c.isdigit() for c in token):
            words = []
        else:
            words.append(token)
    return words


def same_street_name(address: str, nbn_street: str) -> bool:
    """Return True if a GNAF address and an NBN one, both without postcode, have the same street name."""
    words = street_words(address)
    if not words or not any(c.isdigit() for c in address):
        return True
    # NBN's street name ends at the street type. The suburb after it must not count: "85 WENTWORTH STREET WENTWORTH" is
    # not "85 Cadell St, Wentworth"
    nbn_words = street_words(nbn_street)
    type_index = next((i for i, w in enumerate(nbn_words) if i and w in STREET_TYPE_WORDS), len(nbn_words))
    nbn_words = nbn_words[: type_index + 1]
    name_word = words[0]
    if len(words) > 1 and name_word in VAGUE_STREET_WORDS:
        if words[1] in STREET_TYPES:  # "THE ESPLANADE"
            return nbn_words[:2] in ([name_word, words[1]], [name_word, STREET_TYPES[words[1]]])
        name_word = words[1]
    # tolerate GNAF/NBN spelling variants such as JENSENS/Jensen, MURPHY/Murphys and HUNTER/Huntersvale
    stem = name_word[:4] if len(name_word) >= 4 else name_word
    return any(
        word == name_word
        or (len(name_word) >= 4 and word.startswith(stem) and (word in name_word or name_word in word))
        for word in nbn_words
    )


def get_distance(position: tuple[float, float] | None, nbn_record: dict) -> float | None:
    """Return the metres between a (latitude, longitude) and an NBN suggestion or addressDetail, or None if unknown."""
    if not position or not nbn_record.get("latitude") or not nbn_record.get("longitude"):
        return None
    latitude, longitude = position
    east = (nbn_record["longitude"] - longitude) * math.cos(math.radians(latitude))
    return math.hypot(nbn_record["latitude"] - latitude, east) * 111195


def is_too_far(address: str, nbn_address: str, distance: float) -> bool:
    """Return True if a GNAF address and an NBN one that read the same are too far apart to be one property."""
    street, nbn_street = POSTCODE_RE.sub("", address), NBN_ENDING_RE.sub("", nbn_address)
    numbers = address_numbers(street)
    if not numbers["street"]:
        lots = [int(re.match(r"\d+", lot)[0]) for lot in numbers["lot"] if lot[0].isdigit()]
        return distance > (MAX_DISTANCE_HIGH_LOT if lots and min(lots) >= MIN_HIGH_LOT else MAX_DISTANCE_LOT)
    if street_words(street)[-1:] == street_words(nbn_street)[-1:]:
        return distance > MAX_DISTANCE
    postcode, nbn_postcode = POSTCODE_RE.search(address), re.search(r" (\d{4})(,? Australia)?$", nbn_address, re.I)
    same_postcode = postcode and nbn_postcode and postcode[1].zfill(4) == nbn_postcode[1]
    return distance > (MAX_DISTANCE_SAME_POSTCODE if same_postcode else MAX_DISTANCE_OTHER_SUBURB)


def match_quality(address: str, nbn_address: str, distance: float = None) -> str:
    """Compare a GNAF address with an NBN one: MATCH_EXACT, MATCH_BUILDING or MATCH_OTHER.

    An exact match may differ in wording ("VILLA 3" and "Unit 3"), give a range for one number ("22" and "22-24") and
    carry a lot number that ours lacks ("Lot 394 24 Drummond Dr" for "24 DRUMMOND DRIVE"). The level of a unit is
    ignored, as NBN leaves most of them out, but "LEVEL 9, 4 MARTIN PLACE" is not "L 8 4 Martin Pl".
    distance is the metres between the two, if known."""
    street = POSTCODE_RE.sub("", address)
    nbn_street = NBN_ENDING_RE.sub("", nbn_address)
    wanted, got = address_numbers(street), address_numbers(nbn_street)
    if not same_street_name(street, nbn_street):
        return MATCH_OTHER
    if not all(any(same_street_number(w, g) for g in got["street"]) for w in wanted["street"]):
        return MATCH_OTHER
    if distance is not None and is_too_far(address, nbn_address, distance):
        return MATCH_OTHER
    if not wanted["lot"] <= got["lot"]:
        # "LOT 5 CLEMENTS ROAD" could be "249 Clements Rd", but nothing shows that it is
        return MATCH_OTHER
    if wanted["sub"] != got["sub"] or wanted["storage"] != got["storage"]:
        return MATCH_BUILDING if wanted["street"] else MATCH_OTHER
    if not wanted["sub"] and wanted["level"] != got["level"]:
        return MATCH_BUILDING
    return MATCH_EXACT


def suggestion_rank(address: str, suggestion: str, distance: float = None) -> tuple:
    """Sort key for suggestions that match: street type, exact numbers, unit type, locality, distance, similarity."""
    street = POSTCODE_RE.sub("", address)
    wanted, got = address_numbers(street), address_numbers(NBN_ENDING_RE.sub("", suggestion))
    exact = all(wanted[k] == got[k] for k in ("lot", "sub", "street"))
    words = set(re.findall(r"[a-z]+", suggestion.lower()))
    street_type = next((w for w in street_words(street)[1:] if w in STREET_TYPES), None)
    same_type = street_type is None or street_type in words or STREET_TYPES[street_type] in words
    # "Unit 3" and "Shop 3" can both exist in one building
    is_shop = [bool(w & {"shop", "suite", "se", "office", "kiosk"}) for w in (set(street.lower().split()), words)]
    # NBN suggestions look like "<street address>, <Locality>, <STATE>" or "..., <Locality> <STATE> <pc>, Australia"
    parts = [p.strip() for p in suggestion.split(",")]
    locality = (
        parts[-2]
        if len(parts) >= 3 and parts[-1].isalpha() and len(parts[-1]) <= 3
        else parts[1] if len(parts) > 1 else ""
    )
    locality = re.sub(r"\s+[A-Z]{2,3}\s+\d{4}$", "", locality).lower()
    same_locality = bool(locality) and f" {locality}|" in f" {street.lower()}|"
    ratio = difflib.SequenceMatcher(None, address.lower(), suggestion.lower()).ratio()
    return same_type, exact, is_shop[0] == is_shop[1], same_locality, -round((distance or 0) / 100), ratio


def choose_suggestion(
    address: str, position: tuple[float, float] | None, suggestions: list[dict], same_unit_type: bool = False
) -> dict | None:
    """Return the suggestion that is the same property as the address, or None.

    With same_unit_type=True, "Shop 3" is not accepted for "UNIT 3"."""
    matches = []
    for suggestion in suggestions:
        distance = get_distance(position, suggestion)
        if match_quality(address, suggestion["formattedAddress"], distance) == MATCH_EXACT:
            rank = suggestion_rank(address, suggestion["formattedAddress"], distance)
            if rank[2] or not same_unit_type:
                matches.append((rank, suggestion))
    return max(matches, key=lambda m: m[0])[1] if matches else None


def lookup_queries(address: str) -> list[str]:
    """Return the texts to search NBN for, in order: later ones are only needed if nothing matched the earlier ones."""
    postcode = POSTCODE_RE.search(address)
    street = POSTCODE_RE.sub("", address)
    ending = f" {postcode[1].zfill(4)}" if postcode and postcode[1] != "None" else ""
    without_level = LEVEL_RE.sub("", street)  # NBN's search finds nothing for "UNIT 1204, LEVEL 12, 560 ..."
    if "," not in without_level:
        return [street + ending]
    as_unit = UNIT_ALIASES_RE.sub("UNIT", without_level)
    # "UNIT" first, as NBN rarely finds "FLAT 5, ..." or "VILLA 5, ...". The last one finds a few that the others don't.
    queries = [as_unit + ending, without_level + ending, as_unit.replace(",", "")]
    return list(dict.fromkeys(queries))


def split_unit(address: str) -> tuple[str | None, str]:
    """Split a GNAF address into unit (or None) and building: "UNIT 4, 31 SMITH ST" -> "UNIT 4", "31 SMITH ST"."""
    unit, comma, building = address.rpartition(", ")
    return (unit, building) if comma and building[:1].isdigit() else (None, address)


class Building:
    """A street number, and the NBN records found there so far. Shared by the threads."""

    def __init__(self, name: str, position: tuple[float, float], units: int = 0):
        self.name = name  # such as "31 SMITH STREET SUBURB 2000"
        self.query = lookup_queries(name)[0]
        self.position = position  # (latitude, longitude) of any unit
        self.units = units  # how many units GNAF lists
        self.lock = threading.Lock()  # held during the search for the building
        self.searched = False
        self.found = self.missed = 0  # how many of its units have their own NBN record, and how many don't
        self.complete = False  # True if suggestions has all of NBN's records for this building
        self.suggestions: dict[str, dict] = {}  # by locID
        self.details: dict[str, dict] = {}  # by locID: the NBN details of some of the suggestions

    def add(self, records: list[dict]):
        """Remember the suggestions that are in this building."""
        for record in records:
            quality = match_quality(self.name, record["formattedAddress"], get_distance(self.position, record))
            if quality in (MATCH_EXACT, MATCH_BUILDING):
                self.suggestions[record["id"]] = record

    def add_details(self, loc_id: str, details: dict):
        """Remember an NBN record, if it is in this building."""
        self.add([{**details["addressDetail"], "id": loc_id}])
        if loc_id in self.suggestions:
            self.details[loc_id] = details

    def get_suggestions(self) -> list[dict]:
        """Return a copy of the suggestions, as other threads may be adding to them."""
        return list(self.suggestions.copy().values())

    def get_own_record(self) -> dict | None:
        """Return NBN's record for the whole building (or the house or shop at the front), if one has been found."""
        return choose_suggestion(self.name, self.position, self.get_suggestions())

    def renumber(self, query: str) -> list[str]:
        """Return the query with the street number as NBN writes it, if it differs: 444-446 or 18, for 446 or 18-22."""
        number, street = self.name.split(" ", 1)
        numbers = Counter(
            n
            for s in self.get_suggestions()
            for n in address_numbers(NBN_ENDING_RE.sub("", s["formattedAddress"]))["street"]
            if n != number.lower() and same_street_number(number.lower(), n)
        )
        start = f"{number} {street.split()[0]}"
        return [query.replace(start, f"{n.upper()} {street.split()[0]}") for n, _ in numbers.most_common(1)]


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
                delay = max(self._next_slot, self._resume_at) - now
                if delay <= 0:
                    self._next_slot = now + self.interval
                    return
            time.sleep(delay)  # then check again: another thread may have taken the slot or been blocked meanwhile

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

    def search(self, query: str) -> list[dict]:
        """Return NBN's suggestions for the text. Those without an NBN locID (they come from Google) are left out."""
        result = self.get_nbn_data_json(self.LOOKUP_URL + urllib.parse.quote(query))
        return [s for s in result.get("suggestions", []) if s.get("id", "").startswith("LOC")]

    def search_building(self, building: Building):
        """Search for the building itself, once: for a small building, NBN answers with all of its units."""
        with building.lock:
            if not building.searched:
                suggestions = self.search(building.query)
                building.add(suggestions)
                building.complete = 0 < len(building.suggestions) and len(suggestions) < MAX_SUGGESTIONS
                building.searched = True

    def find_suggestion(
        self, address: str, position: tuple[float, float] | None, building: Building | None
    ) -> dict | None:
        """Return the suggestion that matches the address, or None."""
        match = self.search_for_match(address, position, building)
        if building:
            with building.lock:
                building.found += bool(match)
                building.missed += not match
        return match

    def search_for_match(
        self, address: str, position: tuple[float, float] | None, building: Building | None
    ) -> dict | None:
        """Search for the address, with as few requests as possible, and return the matching suggestion or None."""
        if building and building.units <= MAX_SUGGESTIONS:
            self.search_building(building)
        queries = lookup_queries(address)
        for query in queries:  # more are added below
            if building:
                # another unit's search may have returned this one too
                found = building.get_suggestions()
                if match := choose_suggestion(address, position, found, same_unit_type=not building.complete):
                    return match
                if building.complete:
                    return None  # NBN listed every unit it has, and this isn't one of them
                if building.searched and query == building.query:
                    continue  # the address is the building itself
            suggestions = self.search(query)
            # NBN's autocomplete returns nearby properties too (e.g. "LOT 41 WIDE BAY HIGHWAY KINBOMBI" gives only
            # "Lot 893 4150 Wide Bay Hwy, Cinnabar"), so only accept a suggestion that is the same property
            if match := choose_suggestion(address, position, suggestions):
                return match
            if building:
                building.add(suggestions)
                if query == queries[0]:
                    self.search_building(building)
                    if building.missed >= MAX_THOROUGH_MISSES and building.missed > building.found:
                        break
                    queries[1:1] = building.renumber(query)
        return choose_suggestion(address, position, building.get_suggestions()) if building else None

    def get_nbn_loc_id(
        self,
        key: str,
        address: str,
        refresh: bool = False,
        position: tuple[float, float] = None,
        building: Building = None,
    ) -> str:
        """Return the NBN locID for the provided address, or None if NBN doesn't list it.

        With refresh=True the cached locID is ignored and looked up again (NBN sometimes retires a locID).
        position is the (latitude, longitude) of the address. building is the one that a unit is in: it is shared by all
        of its units, so that they can use each other's searches."""
        if key in CACHE and not refresh:
            return CACHE[key]
        # NBN also has places/v1/nearby?lat=&lng=, but it returned nothing for all 32 positions tried in Dec 2026
        if suggestion := self.find_suggestion(address, position, building):
            CACHE[key] = suggestion["id"]  # cache indefinitely
            return suggestion["id"]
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
