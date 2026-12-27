#!/usr/bin/env python3
"""Main script for fetching NBN data for a suburb from the NBN API and writing to a GeoJSON file."""

import argparse
import logging
import math
import os
import sys
import traceback
from collections import Counter, defaultdict
from collections.abc import Generator
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from threading import Lock, local

import geojson
import requests
from data import Address, AddressList
from db import AddressDB, add_db_arguments, connect_to_db
from geojson import write_geojson_file
from nbn import (
    MATCH_BUILDING,
    MATCH_ENTRY,
    MATCH_EXACT,
    MATCH_NEARBY,
    MATCH_UNKNOWN,
    MAX_SUGGESTIONS,
    STORAGE_WORDS,
    Building,
    NBNApi,
    get_distance,
    match_quality,
    split_unit,
)
from suburbs import (
    defer_suburb,
    read_all_suburbs,
    update_processed_dates,
    update_suburb_in_all_suburbs,
)
from utils import print_progress_bar

# a cache of gnaf_pid -> loc_id mappings (from previous results), and a max-age for that cache
GNAF_PID_TO_LOC: dict[str, str] = {}
# a cache of gnaf_pid -> Address for FTTP addresses (which won't change)
GNAF_PID_TO_FTTP_ADDRESS: dict[str, Address] = {}
# gnaf_pid -> Address from the previous results, used as a fallback when the NBN API lookup for an address fails
GNAF_PID_TO_PREVIOUS_ADDRESS: dict[str, Address] = {}
MAX_LOC_CACHE_AGE_DAYS = 180
# The buildings in this suburb, by name: "31 SMITH STREET SUBURB 2000" has "UNIT 4, 31 SMITH STREET SUBURB 2000" in it
BUILDINGS: dict[str, Building] = {}
# True if the suburb has had its matches rechecked, or this is the recheck: NBN's record for an address is then only
# published if it is an exact match
CHECK_MATCHES = False
# True during the recheck: addresses that were found to have no record of their own are searched for again
RECHECK_MATCHES = False
MAX_RECHECK_AGE_DAYS = 180

# A unit that NBN doesn't list gets the answer of the other units in the building if at least this many are known, and
# they all agree. In the Dec 2026 results a unit had the same answer as the only other unit known in 82% of cases, as
# two others that agreed in 96%, three to five in 99%, and six or more in 99.9%.
MIN_AGREEING_UNITS = 2
# An address that nothing is known about gets the answer of the homes around it, if the nearest ones all have the same.
# Tested on homes with a known answer: with 5 it was right in 97.2% of cases, with 8 in 98.8% and with 12 in 99.4%.
MIN_AGREEING_HOMES = 12
MAX_DISTANCE_NEARBY = 250  # metres
# the answers for an address: these are what the map shows
NBN_FIELDS = ("tech", "upgrade", "tech_change_status", "target_eligibility_quarter")

# If NBN API lookups for a suburb fail at more than this rate (once there are at least MIN_FAILURES_TO_ABORT failures)
# then the API is treated as unavailable: the suburb is abandoned without writing results, rather than overwriting good
# data with a partial set. (Nov 2026: a TLS chain problem made every lookup fail for a week, and ~1M addresses were
# silently dropped from the results because failed addresses were simply left out of the output.)
MAX_FAILURE_RATE = 0.05
MIN_FAILURES_TO_ABORT = 20

# A suburb's results are not overwritten if that would remove more than this share of the addresses in its file:
# - addresses that are still in the DB. Nothing should remove these, so a loss means a bug or a bad run (Dec 2026:
#   11,000 addresses vanished from Reservoir in one run). 5% means any loss at all in a suburb of under 20 addresses.
# - addresses that are no longer in the DB. G-NAF retires addresses and moves suburb boundaries (the Nov 2026 release
#   removed over 10% of 409 suburbs, and over half of 12), so only a loss of most of the suburb is suspicious.
MAX_LOST_IN_DB = 0.05
MAX_LOST_NOT_IN_DB = 0.5


class NBNApiUnavailableError(Exception):
    """Too many NBN API lookups failed for a suburb; its results should not be written."""


class FailureTracker:
    """Thread-safe tally of NBN API lookups and how many of them failed with a network/HTTP error."""

    def __init__(self):
        self.attempts = 0
        self.failures = 0
        self._tripped = False
        self._lock = Lock()

    def record(self, failed: bool):
        with self._lock:
            self.attempts += 1
            if failed:
                self.failures += 1
            if self.failures >= MIN_FAILURES_TO_ABORT and self.failures > self.attempts * MAX_FAILURE_RATE:
                self._tripped = True

    def too_many_failures(self) -> bool:
        """Return True once the failure rate has been too high, even if it has since dropped.

        Addresses are skipped while this is True, so it must not go back to False: requests already in flight could then
        bring the rate back under the limit, and the suburb was written without the skipped addresses (Dec 2026)."""
        return self._tripped


def copy_nbn_fields(source: Address, target: Address):
    """Copy the NBN-derived fields from one Address to another."""
    target.loc_id = source.loc_id
    target.tech = source.tech
    target.upgrade = source.upgrade
    target.tech_change_status = source.tech_change_status
    target.program_type = source.program_type
    target.target_eligibility_quarter = source.target_eligibility_quarter
    target.match = source.match


def set_nbn_details(address: Address, details: dict):
    """Fill in the NBN-derived fields of an Address from the NBN details of its locID."""
    address_detail = details["addressDetail"]
    # altReasonCode is sometimes missing (Dec 2026); a KeyError here used to drop the address from the results
    if address_detail.get("altReasonCode") in CT_UPGRADE_MAP:
        address.tech = CT_UPGRADE_MAP[address_detail["altReasonCode"]]
        address.upgrade = address_detail["techType"]
    else:
        address.tech = address_detail["techType"]
        address.upgrade = address_detail.get("altReasonCode", "UNKNOWN")
    address.tech_change_status = address_detail.get("techChangeStatus")
    address.program_type = address_detail.get("programType")
    address.target_eligibility_quarter = address_detail.get("targetEligibilityQuarter")
    address.match = get_match(address, details)


def get_match(address: Address, details: dict) -> str | None:
    """Return how well the NBN details fit the address, or None if NBN gave no address."""
    record = details["addressDetail"]
    nbn_address = record.get("formattedAddress")
    distance = get_distance((address.latitude, address.longitude), record)
    return match_quality(address.name, nbn_address, distance) if nbn_address else None


def set_no_record(address: Address):
    """Mark that NBN has no record of this address itself, so that it doesn't show another property's."""
    address.loc_id = address.tech = address.upgrade = address.program_type = None
    address.tech_change_status = address.target_eligibility_quarter = None
    address.match = MATCH_ENTRY if is_building_entry(address) else MATCH_UNKNOWN


def is_building_entry(address: Address) -> bool:
    """Return True if the address is a building with two or more units that are listed separately."""
    return address.name in BUILDINGS and BUILDINGS[address.name].units > 1


def get_buildings(addresses: AddressList) -> dict[str, Building]:
    """Return the buildings that have units, by name."""
    buildings = {}
    for address in addresses:
        unit, name = split_unit(address.name)
        if unit:
            if name not in buildings:
                buildings[name] = Building(name, (address.latitude, address.longitude), units=0)
            buildings[name].units += unit.split()[0].lower() not in STORAGE_WORDS
    return buildings


# map the 'upgrade' value ending with _CT to a new 'tech' status
CT_UPGRADE_MAP = {
    "FTTN_CT": "FTTN",
    "SAT_CT": "SATELLITE",
    "FTTC_CT": "FTTC",
    "FW_CT": "WIRELESS",
    "FTTB_CT": "FTTB",
    "HFC_CT": "HFC",
}


def select_suburb(target_suburb: str, target_state: str) -> Generator[tuple[str, str], None, None]:
    """Return a generator(suburb,state) tuple based on the provided input or the next suburb in the list."""

    # 0. If suburb/state are given return that (only)
    all_suburbs = read_all_suburbs()
    if target_suburb is not None and target_state is not None:
        logging.info("Selecting explicit %s, %s", target_suburb, target_state)
        target_state = target_state.upper()
        for suburb in all_suburbs.get(target_state, []):
            if suburb.name.lower() == target_suburb.lower():
                yield suburb.name.upper(), target_state
                return
        # don't go on to process every other suburb
        logging.error("Suburb %s, %s not found", target_suburb, target_state)
        return

    # 1. find suburbs that have not been processed
    logging.info("Checking for unprocessed suburbs...")
    for state, suburb_list in all_suburbs.items():
        for suburb in suburb_list:
            if suburb.processed_date is None:
                yield suburb.name.upper(), state

    # 3. find suburbs for reprocessing
    logging.info("Checking for all suburbs...")
    by_date = sorted(
        (suburb.processed_date, suburb.name.upper(), state)
        for state, suburb_list in all_suburbs.items()
        for suburb in suburb_list
        if suburb.processed_date
    )
    for _, name, state in by_date:
        yield name, state


def is_not_found(err: Exception) -> bool:
    """Return True if the error is an HTTP 404 from the NBN API."""
    response = getattr(err, "response", None)
    return response is not None and response.status_code == 404


def get_address(nbn: NBNApi, address: Address, get_status=True, failures: FailureTracker = None) -> Address:
    """Return an Address for the given db address, probably augmented with data from the NBN API."""
    # Check if we have cached FTTP data for this address
    if cached_fttp_address := GNAF_PID_TO_FTTP_ADDRESS.get(address.gnaf_pid):
        # Return the cached FTTP address data (FTTP tech won't change)
        copy_nbn_fields(cached_fttp_address, address)
        return address
    previous_address = GNAF_PID_TO_PREVIOUS_ADDRESS.get(address.gnaf_pid)
    if (
        CHECK_MATCHES
        and not RECHECK_MATCHES
        and previous_address
        and previous_address.match in (MATCH_BUILDING, MATCH_ENTRY, MATCH_NEARBY, MATCH_UNKNOWN)
        and not previous_address.loc_id
    ):
        copy_nbn_fields(previous_address, address)  # there was no record of it at the recheck: don't search every time
        return address

    def get_building() -> Building:
        name = split_unit(address.name)[1]
        return BUILDINGS.setdefault(name, Building(name, (address.latitude, address.longitude)))

    def find_loc_id(refresh: bool = False) -> str | None:
        if CHECK_MATCHES and is_building_entry(address):
            return None  # not a home: NBN's record for the whole building is used if a unit's search returns it
        return nbn.get_nbn_loc_id(
            address.gnaf_pid,
            address.name,
            refresh=refresh,
            position=(address.latitude, address.longitude),
            building=get_building(),
        )

    failed = False
    match = None
    try:
        address.loc_id = GNAF_PID_TO_LOC.get(address.gnaf_pid) or find_loc_id()
        if address.loc_id and get_status:
            try:
                status = nbn.get_nbn_loc_details(address.loc_id)
            except requests.exceptions.HTTPError as err:
                if not is_not_found(err):
                    raise
                # NBN has retired this locID (Dec 2026: LOC000108064420 started returning 404, and the suburb was
                # abandoned on every run because the 404s were counted as API failures). Look the address up again.
                old_loc_id = address.loc_id
                address.loc_id = find_loc_id(refresh=True)
                if not address.loc_id or address.loc_id == old_loc_id:
                    raise
                logging.info("%s moved from %s to %s", address.name, old_loc_id, address.loc_id)
                status = nbn.get_nbn_loc_details(address.loc_id)
            if CHECK_MATCHES and get_match(address, status) not in (MATCH_EXACT, None):
                get_building().add_details(address.loc_id, status)  # it may be another unit in the building
                old_loc_id = address.loc_id
                address.loc_id = find_loc_id(refresh=True)
                logging.info("%s rematched from %s to %s", address.name, old_loc_id, address.loc_id)
                status = nbn.get_nbn_loc_details(address.loc_id) if address.loc_id else None
                match = MATCH_EXACT  # the text of the suggestion matched, even if that of the details doesn't
        if address.loc_id and get_status:
            set_nbn_details(address, status)
            address.match = match or address.match
        elif CHECK_MATCHES and previous_address:
            set_no_record(address)
    except requests.exceptions.RequestException as err:
        # 404 means NBN does not know this location: an answer about the address, not an API outage, so it must not
        # count towards abandoning the suburb.
        failed = not is_not_found(err)
        logging.warning("Error fetching NBN data for %s: %s", address.name, err)
    except ValueError as err:
        logging.warning("Error fetching NBN data for %s: %s", address.name, err)
    except Exception:
        # gobble all exceptions so we can continue processing!
        logging.warning(traceback.format_exc())

    # An address with no tech/upgrade is left out of the results file, i.e. it would be deleted. Whether the lookup
    # failed or NBN's search simply found nothing for this address, keep what we knew before.
    if not (address.tech and address.upgrade) and address.match not in (MATCH_ENTRY, MATCH_UNKNOWN):
        if previous_address:
            copy_nbn_fields(previous_address, address)

    if failures is not None:
        failures.record(failed)
    return address


def get_all_addresses(
    db_addresses: AddressList, max_threads: int = 10, get_status: bool = True, progress_bar: bool = False
) -> AddressList:
    """Fetch all addresses for suburb+state from the DB and then fetch the upgrade+tech details for each address."""
    # Addresses are handed to threads one at a time. That costs microseconds against ~0.5s per NBN request, and keeps
    # every thread busy: with batches of 200, the 61% of suburbs with up to 200 addresses ran on a single thread.
    log_interval = 200
    addresses_completed = 0
    lock = Lock()
    failures = FailureTracker()
    thread_data = local()

    def init_thread():
        """Give each thread its own NBNApi for the whole suburb, so that its connection to NBN is reused."""
        thread_data.nbn = NBNApi()

    def process_address(address: Address) -> Address:
        """Augment a DB address with NBN data."""
        if failures.too_many_failures():
            return address  # the API is failing: stop sending requests, the suburb will be abandoned below
        address = get_address(thread_data.nbn, address, get_status, failures)
        with lock:
            nonlocal addresses_completed
            addresses_completed += 1
            if progress_bar:
                print_progress_bar(
                    addresses_completed, len(db_addresses), prefix="Progress:", suffix="Complete", length=50
                )
            elif addresses_completed % log_interval == 0 or addresses_completed == len(db_addresses):
                logging.info("Completed %d requests", addresses_completed)
        return address

    logging.info("Submitting %d requests to add NBNco data...", len(db_addresses))
    with ThreadPoolExecutor(max_workers=max_threads, thread_name_prefix="nbn", initializer=init_thread) as executor:
        addresses = list(executor.map(process_address, db_addresses))  # in the same order as db_addresses

    if failures.too_many_failures():
        raise NBNApiUnavailableError(
            f"{failures.failures} of {failures.attempts} NBN API lookups failed (see warnings above for the cause)"
        )
    if failures.failures:
        logging.info("%d of %d NBN API lookups failed (kept previous data)", failures.failures, failures.attempts)
    return addresses


def get_building_answer(nbn: NBNApi, building: Building, units: AddressList) -> tuple[Address | None, int]:
    """Return the answer that all of the units found in a building share, or None, and how many were found.

    units are the addresses in the building that have their own NBN record."""
    known = {address.loc_id: address for address in units}
    own_record = building.get_own_record()
    records = {loc_id: details for loc_id, details in building.details.items() if loc_id not in known}
    if len(known) + len(records) < MIN_AGREEING_UNITS:
        # NBN's units can have other numbers than ours, so use those that its search returned
        loc_ids = [loc_id for loc_id in building.suggestions if loc_id not in known][:MAX_SUGGESTIONS]
        records = {loc_id: nbn.get_nbn_loc_details(loc_id) for loc_id in loc_ids}
    for loc_id, details in records.items():
        known[loc_id] = Address(building.name, None, building.position[1], building.position[0], loc_id)
        set_nbn_details(known[loc_id], details)
    answers = {tuple(getattr(address, field) for field in NBN_FIELDS) for address in known.values()}
    # NBN may have a single record for the whole building, such as a retirement village
    is_whole_building = building.complete and own_record and len(known) == 1
    if (
        len(answers) == 1
        and ("NULL" not in next(iter(answers)))
        and (len(known) >= MIN_AGREEING_UNITS or is_whole_building)
    ):
        return next(iter(known.values())), len(known)
    return None, len(known)


def fill_from_buildings(nbn: NBNApi, addresses: AddressList):
    """Give the addresses that have no NBN record of their own the answer for their building, or mark it as unknown."""
    missing, units = defaultdict(list), defaultdict(list)
    for address in addresses:
        name = split_unit(address.name)[1]
        if not address.loc_id and address.match in (MATCH_BUILDING, MATCH_ENTRY, MATCH_NEARBY, MATCH_UNKNOWN):
            missing[name].append(address)
        elif name != address.name and address.loc_id and address.tech and address.match in (MATCH_EXACT, None):
            units[name].append(address)

    for name, building_addresses in missing.items():
        answer, known_count = None, 0
        if building := BUILDINGS.get(name):
            try:
                if own_record := building.get_own_record():
                    for address in building_addresses:
                        if address.name == name:
                            address.loc_id = own_record["id"]
                            set_nbn_details(address, nbn.get_nbn_loc_details(address.loc_id))
                answer, known_count = get_building_answer(nbn, building, units[name])
            except (requests.exceptions.RequestException, ValueError) as err:
                logging.warning("Error fetching NBN data for %s: %s", name, err)
                for address in building_addresses:  # keep what we had, so that the next run tries again
                    if previous_address := GNAF_PID_TO_PREVIOUS_ADDRESS.get(address.gnaf_pid):
                        copy_nbn_fields(previous_address, address)
                continue
        for address in building_addresses:
            if address.loc_id or (address.tech and known_count < MIN_AGREEING_UNITS):
                continue  # it has its own record after all, or nothing new is known since the recheck
            set_no_record(address)
            address.tech, address.upgrade = "NULL", "NULL_NA"
            if answer:
                for field in NBN_FIELDS:
                    setattr(address, field, getattr(answer, field))
                if address.match == MATCH_UNKNOWN:
                    address.match = MATCH_BUILDING


def fill_from_nearby(addresses: AddressList):
    """Give the addresses that nothing is known about the answer of the nearest homes, if those all have the same one.

    There is one vote for each position, so that a block of flats doesn't outvote the street."""
    shared = find_shared_loc_ids(addresses)
    cells = defaultdict(dict)  # (column, row) of a grid -> {(x, y) in metres: answer}

    def get_position(address: Address) -> tuple[float, float]:
        return address.longitude * math.cos(math.radians(address.latitude)) * 111195, address.latitude * 111195

    def get_cell(position: tuple[float, float]) -> tuple[int, int]:
        return tuple(int(v // MAX_DISTANCE_NEARBY) for v in position)

    for address in addresses:
        if address.loc_id and address.loc_id not in shared and address.match in (MATCH_EXACT, None):
            position = get_position(address)
            cells[get_cell(position)][position] = tuple(getattr(address, field) for field in NBN_FIELDS)

    for address in addresses:
        if address.loc_id or address.match not in (MATCH_NEARBY, MATCH_UNKNOWN):
            continue
        position = get_position(address)
        column, row = get_cell(position)
        homes = [
            (math.dist(position, other), answer)
            for c in (column - 1, column, column + 1)
            for r in (row - 1, row, row + 1)
            for other, answer in cells.get((c, r), {}).items()
        ]
        homes = sorted((home for home in homes if home[0] <= MAX_DISTANCE_NEARBY), key=lambda home: home[0])
        answers = [answer for _, answer in homes[:MIN_AGREEING_HOMES]]
        # the target date can differ from one side of a street to the other, so it is only used if it is the same too
        same = len(answers) == MIN_AGREEING_HOMES and len({answer[:-1] for answer in answers}) == 1
        if same and answers[0][0] != "NULL":
            address.tech, address.upgrade, address.tech_change_status, quarter = answers[0]
            address.target_eligibility_quarter = quarter if len({answer[-1] for answer in answers}) == 1 else None
            address.match = MATCH_NEARBY
        else:
            set_no_record(address)
            address.tech, address.upgrade = "NULL", "NULL_NA"


def remove_duplicate_addresses(addresses: AddressList) -> AddressList:
    """remove duplicates (same address + same locID: ignore gnaf_pid)"""
    unique_addresses = set()
    output = []
    for address in addresses:
        key = (address.name, address.loc_id)
        if key in unique_addresses:
            logging.warning("Remove duplicate address: %s", address.name)
        else:
            unique_addresses.add(key)
            output.append(address)
    return output


def find_excessive_loss(previous: AddressList, db_addresses: AddressList, addresses: AddressList) -> str | None:
    """Return a description of the problem if writing these addresses would lose too many of the previous ones."""
    written = [a for a in addresses if a.tech and a.upgrade]
    written_pids = {a.gnaf_pid for a in written}
    written_names = {a.name for a in written}  # one G-NAF address can have several gnaf_pids, only one of which is kept
    lost = [a for a in previous if a.gnaf_pid not in written_pids and a.name not in written_names]
    db_pids = {a.gnaf_pid for a in db_addresses}
    lost_in_db = sum(a.gnaf_pid in db_pids for a in lost)
    lost_not_in_db = len(lost) - lost_in_db
    if lost_in_db > len(previous) * MAX_LOST_IN_DB:
        return f"{lost_in_db} of {len(previous)} addresses would be lost although they are still in the DB"
    if lost_not_in_db > len(previous) * MAX_LOST_NOT_IN_DB:
        return f"{lost_not_in_db} of {len(previous)} addresses would be lost because they are not in the DB"
    return None


def find_shared_loc_ids(addresses: AddressList) -> set[str]:
    """Return the locIDs that are stored for more than one address, i.e. are wrong for at least some of them."""
    return {loc_id for loc_id, count in Counter(a.loc_id for a in addresses).items() if loc_id and count > 1}


def process_suburb(
    db: AddressDB,
    state: str,
    suburb: str,
    max_threads: int = 10,
    progress_bar: bool = False,
    allow_loss: bool = False,
    recheck_matches: bool = False,
):
    """Query the DB for addresses, augment them with upgrade+tech details, and write the results to a file.

    With allow_loss=True the results are written even if many existing addresses would be removed.
    With recheck_matches=True, addresses with a doubtful match are looked up again, unless that was done recently."""
    # get addresses from DB
    logging.info("Fetching all addresses for %s, %s", suburb.title(), state)
    db_addresses = db.get_addresses(suburb, state)
    db_addresses.sort(key=lambda k: k.name)
    logging.info("Fetched %d addresses from database", len(db_addresses))

    # if the output file exists already then use it to cache locid lookup
    global GNAF_PID_TO_LOC, GNAF_PID_TO_FTTP_ADDRESS, GNAF_PID_TO_PREVIOUS_ADDRESS
    global BUILDINGS, CHECK_MATCHES, RECHECK_MATCHES
    GNAF_PID_TO_LOC, GNAF_PID_TO_FTTP_ADDRESS, GNAF_PID_TO_PREVIOUS_ADDRESS = {}, {}, {}
    BUILDINGS = get_buildings(db_addresses)
    CHECK_MATCHES = RECHECK_MATCHES = False
    matches_rechecked = None  # the date
    previous_addresses = []
    if results := geojson.read_geojson_file(suburb, state):
        logging.info("Loaded %d addresses from output file", len(results["features"]))
        # however old the file is, its data is better than losing an address
        previous_addresses = [geojson.feature_to_address(feature) for feature in results["features"]]
        GNAF_PID_TO_PREVIOUS_ADDRESS = {address.gnaf_pid: address for address in previous_addresses}
        # units with a locID of their own show that NBN lists the units of that building
        shared = find_shared_loc_ids(previous_addresses)
        for address in previous_addresses:
            if (building := BUILDINGS.get(split_unit(address.name)[1])) and address.loc_id not in shared:
                building.found += bool(address.loc_id) and address.name != building.name
        matches_rechecked = results.get("matches_rechecked")
        CHECK_MATCHES = recheck_matches or bool(matches_rechecked)
        RECHECK_MATCHES = recheck_matches and (
            not matches_rechecked
            or (datetime.now() - datetime.fromisoformat(matches_rechecked)).days >= MAX_RECHECK_AGE_DAYS
        )
        file_generated = datetime.fromisoformat(results["generated"])
        if (datetime.now() - file_generated).days < MAX_LOC_CACHE_AGE_DAYS:
            GNAF_PID_TO_LOC = {address.gnaf_pid: address.loc_id for address in previous_addresses}
            # Cache FTTP addresses since they won't change (but in a recheck, the record may be another address's)
            GNAF_PID_TO_FTTP_ADDRESS = {
                address.gnaf_pid: address
                for address in previous_addresses
                if address.tech == "FTTP"
                and not (
                    RECHECK_MATCHES and (address.loc_id in shared or not address.loc_id or is_building_entry(address))
                )
            }
            if GNAF_PID_TO_FTTP_ADDRESS:
                logging.info("Cached %d FTTP addresses (will skip rechecking)", len(GNAF_PID_TO_FTTP_ADDRESS))
    # get NBN data for addresses
    addresses = get_all_addresses(db_addresses, max_threads, progress_bar=progress_bar)
    if CHECK_MATCHES:
        fill_from_buildings(NBNApi(), addresses)
        fill_from_nearby(addresses)
    addresses = remove_duplicate_addresses(addresses)

    # emit some tallies
    tech_tally = Counter(address.tech for address in addresses)
    logging.info("Completed. Tally of tech types: %s", dict(tech_tally))

    types = [
        "None" if address.loc_id is None else "LOC" if address.loc_id.startswith("LOC") else "Other"
        for address in addresses
    ]
    loc_tally = Counter(types)
    logging.info("Location ID types: %s", dict(loc_tally))
    logging.info("Match quality: %s", dict(Counter(address.match for address in addresses)))

    if problem := find_excessive_loss(previous_addresses, db_addresses, addresses):
        if not allow_loss:
            # Keep the existing file, but send the suburb to the back of the queue: it is the oldest, so otherwise every
            # run would pick it again and no other suburb would ever be updated.
            logging.error("Not writing results for %s, %s: %s (--allow-loss overrides)", suburb.title(), state, problem)
            defer_suburb(suburb, state)
            return
        logging.warning("Writing results for %s, %s anyway: %s", suburb.title(), state, problem)

    if RECHECK_MATCHES:
        matches_rechecked = datetime.now().date().isoformat()
    write_geojson_file(suburb, state, addresses, matches_rechecked=matches_rechecked)
    update_suburb_in_all_suburbs(suburb, state)


def main():
    """Parse command line arguments and start processing selected suburb."""
    parser = argparse.ArgumentParser(
        description="Create GeoJSON files containing FTTP upgrade details for the prescribed suburb."
    )
    parser.add_argument("--suburb", help='The name of a suburb, for example "Bli Bli"')
    parser.add_argument("--state", help='The name of a state, for example "QLD"')
    parser.add_argument(
        "-n",
        "--threads",
        help="The number of threads to use",
        default=10,
        type=int,
        choices=range(1, 41),
    )
    parser.add_argument("--progress", help="Show a progress bar", action=argparse.BooleanOptionalAction)
    parser.add_argument("-t", "--time", help="When on auto mode for how many minutes to process suburbs", type=int)
    parser.add_argument(
        "--allow-loss",
        help="Write the results even if many existing addresses would be removed (only with --suburb and --state)",
        action="store_true",
    )
    parser.add_argument(
        "--recheck-matches",
        help="Look up addresses again if their NBN record is not an exact match (at most every 180 days per suburb)",
        action="store_true",
    )
    add_db_arguments(parser)
    args = parser.parse_args()
    if args.allow_loss and not (args.suburb and args.state):
        parser.error("--allow-loss needs --suburb and --state")

    update_processed_dates()

    db = connect_to_db(args)

    # if runtime is specified, then run for that duration, otherwise run for just one suburb
    runtime = timedelta(minutes=args.time) if args.time else timedelta()
    start_time = datetime.now()
    for suburb, state in select_suburb(args.suburb, args.state):
        logging.info("Processing %s, %s", suburb.title(), state)
        if runtime.total_seconds() > 0:
            elapsed_seconds = timedelta(seconds=round((datetime.now() - start_time).total_seconds()))
            logging.info("Time elapsed: %s/%s", elapsed_seconds, runtime)
        try:
            process_suburb(
                db,
                state,
                suburb,
                args.threads,
                progress_bar=args.progress,
                allow_loss=args.allow_loss,
                recheck_matches=args.recheck_matches,
            )
        except NBNApiUnavailableError as err:
            # leave this suburb's existing results untouched and stop: the next run will retry it (it is still the
            # oldest), and suburbs already completed in this run are kept (they are written as they finish)
            logging.error("Abandoning %s, %s without writing results: %s", suburb.title(), state, err)
            return 1
        if datetime.now() > (start_time + runtime):
            break
    return 0


if __name__ == "__main__":
    LOGLEVEL = os.environ.get("LOGLEVEL", "INFO").upper()
    logging.basicConfig(level=LOGLEVEL, format="%(asctime)s %(levelname)s %(threadName)s %(message)s")
    sys.exit(main())
