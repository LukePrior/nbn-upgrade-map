"""Tests for the match quality in the results, and the one-off recheck of doubtful matches (--recheck-matches)."""

import copy
import re
from datetime import datetime, timedelta

import geojson
import main
import pytest
import requests
import suburbs
from data import Address, Suburb
from diskcache import Cache

# locID -> (NBN's address, techType)
NBN = {
    "LOC1": ("UNIT 1 5 FAKE ST ACTON ACT 2601 Australia", "FTTP"),
    "LOC2": ("UNIT 2 5 FAKE ST ACTON ACT 2601 Australia", "FTTB"),
    "LOC9": ("9 FAKE ST ACTON ACT 2601 Australia", "FTTP"),
    # all the units found in this building have the same answer
    "LOC71": ("UNIT 1 7 FAKE ST ACTON ACT 2601 Australia", "HFC"),
    "LOC72": ("UNIT 2 7 FAKE ST ACTON ACT 2601 Australia", "HFC"),
    # NBN has a record for the shop in front of these units
    "LOC80": ("8 FAKE ST ACTON ACT 2601 Australia", "FTTC"),
    "LOC81": ("UNIT 1 8 FAKE ST ACTON ACT 2601 Australia", "HFC"),
    "LOC82": ("UNIT 2 8 FAKE ST ACTON ACT 2601 Australia", "HFC"),
}


def _address(name: str, pid: str, loc_id=None, tech="FTTP") -> Address:
    fields = {"loc_id": loc_id, "tech": tech, "upgrade": "NULL_NA"} if loc_id else {}
    return Address(name=f"{name} FAKE STREET ACTON 2601", gnaf_pid=pid, longitude=149.0, latitude=-35.0, **fields)


STORED = [
    _address("UNIT 1, 5", "P1", "LOC1"),
    _address("UNIT 2, 5", "P2", "LOC1"),  # wrong: this is unit 1
    _address("UNIT 3, 5", "P3", "LOC1"),  # wrong, but NBN has no unit 3
    _address("9", "P9", "LOC9"),
    _address("7", "P70", "LOC71", "HFC"),  # the building itself, not a home
    _address("UNIT 1, 7", "P71", "LOC71", "HFC"),
    _address("UNIT 2, 7", "P72", "LOC72", "HFC"),
    _address("UNIT 3, 7", "P73", "LOC9", "FTTP"),  # another property. NBN has no unit 3
    _address("8", "P80", "LOC80", "FTTC"),
    _address("UNIT 1, 8", "P81", "LOC81", "HFC"),
    _address("UNIT 2, 8", "P82", "LOC82", "HFC"),
    _address("LOT 4", "P4", "LOC1"),  # another property, and nothing is known about this one
]


class FakeDB:
    def get_addresses(self, suburb, state):
        return [_address(a.name.split(" FAKE")[0], a.gnaf_pid) for a in STORED]


@pytest.fixture(autouse=True)
def requests_sent(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr("nbn.CACHE", Cache(str(tmp_path / "cache")))
    for name in ("GNAF_PID_TO_LOC", "GNAF_PID_TO_FTTP_ADDRESS", "GNAF_PID_TO_PREVIOUS_ADDRESS"):
        monkeypatch.setattr(main, name, {})
    monkeypatch.setattr(main, "RECHECK_MATCHES", False)
    sent = []

    def _get(self, url):
        sent.append(url)
        if url.startswith(self.DETAIL_URL):
            address, tech = NBN[url.split("/")[-1]]
            return {"addressDetail": {"formattedAddress": address, "techType": tech, "altReasonCode": "NULL_NA"}}
        number = re.search(r"(\d+)%20FAKE", url)
        found = [(k, a) for k, (a, _) in NBN.items() if number and f"{number[1]} FAKE" in a]
        return {"suggestions": [{"id": loc_id, "formattedAddress": address} for loc_id, address in found]}

    monkeypatch.setattr("nbn.NBNApi.get_nbn_data_json", _get)
    (tmp_path / "results").mkdir()
    suburbs.write_all_suburbs({"ACT": [Suburb("Acton", datetime(2026, 11, 1), 0)]})
    geojson.write_geojson_file("ACTON", "ACT", copy.deepcopy(STORED))
    return sent


def _process(**kwargs) -> dict[str, tuple]:
    main.process_suburb(FakeDB(), "ACT", "ACTON", max_threads=1, **kwargs)
    addresses, _ = geojson.read_geojson_file_addresses("ACTON", "ACT")
    return {a.gnaf_pid: (a.loc_id, a.tech, a.match) for a in addresses}


def test_normal_run_does_not_recheck(requests_sent):
    assert _process()["P2"] == ("LOC1", "FTTP", None)
    assert not any("autocomplete" in url for url in requests_sent)


RECHECKED = {
    "P1": ("LOC1", "FTTP", "exact"),
    "P2": ("LOC2", "FTTB", "exact"),  # corrected, although it was stored as FTTP
    "P3": (None, "NULL", "unknown"),  # units 1 and 2 have different answers
    "P9": ("LOC9", "FTTP", "exact"),
    "P70": (None, "HFC", "building-entry"),
    "P71": ("LOC71", "HFC", "exact"),
    "P72": ("LOC72", "HFC", "exact"),
    "P73": (None, "HFC", "building"),  # as units 1 and 2 agree
    "P80": ("LOC80", "FTTC", "exact"),  # it has its own record, so it is not only a building
    "P81": ("LOC81", "HFC", "exact"),
    "P82": ("LOC82", "HFC", "exact"),
    "P4": (None, "NULL", "unknown"),
}


def test_recheck_never_keeps_another_propertys_record(requests_sent):
    assert _process(recheck_matches=True) == RECHECKED
    searches = [url for url in requests_sent if "autocomplete" in url]
    # one for each building with a doubtful unit, and one for the lot
    assert len(searches) == len(set(searches)) == 3


def test_unknown_address_has_no_other_fields():
    stored = copy.deepcopy(STORED)
    stored[-1].tech_change_status = "Eligible to Order"
    stored[-1].target_eligibility_quarter = "Jun 2027"
    geojson.write_geojson_file("ACTON", "ACT", stored)
    _process(recheck_matches=True)
    features = geojson.read_geojson_file("ACTON", "ACT")["features"]
    properties = next(f["properties"] for f in features if f["properties"]["gnaf_pid"] == "P4")
    del properties["name"], properties["gnaf_pid"]
    assert properties == {"locID": None, "tech": "NULL", "upgrade": "NULL_NA", "match": "unknown"}


@pytest.mark.parametrize("recheck_matches", [True, False])
def test_recheck_happens_once_and_is_kept(requests_sent, recheck_matches):
    _process(recheck_matches=True)
    rechecked = geojson.read_geojson_file("ACTON", "ACT")["matches_rechecked"]
    assert rechecked == datetime.now().date().isoformat()
    requests_sent.clear()
    assert _process(recheck_matches=recheck_matches) == RECHECKED
    assert not any("autocomplete" in url for url in requests_sent)
    assert geojson.read_geojson_file("ACTON", "ACT")["matches_rechecked"] == rechecked


def test_recheck_is_repeated_after_180_days(requests_sent):
    _process(recheck_matches=True)
    results = geojson.read_geojson_file("ACTON", "ACT")
    results["matches_rechecked"] = (datetime.now() - timedelta(days=181)).date().isoformat()
    geojson.write_json_file("results/ACT/acton.geojson", results)
    requests_sent.clear()
    assert _process(recheck_matches=True) == RECHECKED
    assert any("autocomplete" in url for url in requests_sent)


def test_failed_request_during_recheck_keeps_previous_data(monkeypatch):
    """An address must not be marked as unknown because of a network error."""

    def _search(self, query):
        raise requests.exceptions.ConnectionError("reset")

    monkeypatch.setattr("nbn.NBNApi.search", _search)
    assert _process(recheck_matches=True)["P4"] == ("LOC1", "FTTP", None)


def test_generated_date_can_still_be_read_quickly():
    _process(recheck_matches=True)
    generated = geojson.get_geojson_file_generated("results/ACT/acton.geojson")
    assert generated.date() == datetime.now().date()


def _street(techs: list[str], quarters: list[str] = None) -> list[Address]:
    """Return homes 10m apart, each with its own record, and one address that nothing is known about."""
    homes = [_address(str(i), f"P{i}", f"LOC{i}", tech) for i, tech in enumerate(techs, 1)]
    for i, home in enumerate(homes):
        home.match, home.latitude = "exact", -35.0 + i * 0.0001
        home.target_eligibility_quarter = quarters[i] if quarters else None
    missing = _address("99", "P99")
    missing.match, missing.tech, missing.upgrade = "unknown", "NULL", "NULL_NA"
    return [*homes, missing]


@pytest.mark.parametrize(
    "techs,tech,match",
    [
        (["FTTP"] * 12, "FTTP", "nearby"),
        (["FTTP"] * 11, "NULL", "unknown"),  # too few
        (["FTTP"] * 11 + ["HFC"], "NULL", "unknown"),  # they don't agree
        (["FTTP"] * 12 + ["HFC"], "FTTP", "nearby"),  # only the nearest 12 count
        (["NULL"] * 12, "NULL", "unknown"),
    ],
)
def test_nearby(techs, tech, match):
    addresses = _street(techs)
    main.fill_from_nearby(addresses)
    assert (addresses[-1].tech, addresses[-1].match, addresses[-1].loc_id) == (tech, match, None)
    main.fill_from_nearby(addresses)  # the next run gives the same answer
    assert (addresses[-1].tech, addresses[-1].match) == (tech, match)
    addresses[0].tech = "FTTN"  # and follows the homes around it when they change
    main.fill_from_nearby(addresses)
    assert (addresses[-1].tech, addresses[-1].match) == ("NULL", "unknown")


def test_nearby_target_date_only_if_all_the_same():
    addresses = _street(["FTTN"] * 12, ["Jun 2029"] * 12)
    main.fill_from_nearby(addresses)
    assert addresses[-1].target_eligibility_quarter == "Jun 2029"
    addresses = _street(["FTTN"] * 12, ["Jun 2029"] * 11 + ["Sep 2029"])
    main.fill_from_nearby(addresses)
    assert (addresses[-1].tech, addresses[-1].target_eligibility_quarter) == ("FTTN", None)


def test_nearby_ignores_shared_records_and_one_building_has_one_vote():
    addresses = _street(["FTTP"] * 12)
    for address in addresses[:2]:
        address.loc_id = "LOC1"
    main.fill_from_nearby(addresses)
    assert addresses[-1].match == "unknown"
    addresses = _street(["FTTP"] * 12)
    for address in addresses[:-1]:
        address.latitude = -35.0
    main.fill_from_nearby(addresses)
    assert addresses[-1].match == "unknown"
