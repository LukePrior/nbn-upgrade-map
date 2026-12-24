"""Tests for the match quality in the results, and the one-off recheck of doubtful matches (--recheck-matches)."""

import copy
from datetime import datetime

import geojson
import main
import pytest
import suburbs
from data import Address, Suburb
from diskcache import Cache

# locID -> (NBN's address, techType)
NBN = {
    "LOC1": ("UNIT 1 5 FAKE ST ACTON ACT 2601 Australia", "FTTP"),
    "LOC2": ("UNIT 2 5 FAKE ST ACTON ACT 2601 Australia", "FTTB"),
    "LOC9": ("9 FAKE ST ACTON ACT 2601 Australia", "FTTP"),
}


def _address(name: str, pid: str, loc_id=None, tech="FTTP") -> Address:
    fields = {"loc_id": loc_id, "tech": tech, "upgrade": "NULL_NA"} if loc_id else {}
    return Address(name=f"{name} FAKE STREET ACTON 2601", gnaf_pid=pid, longitude=149.0, latitude=-35.0, **fields)


STORED = [
    _address("UNIT 1, 5", "P1", "LOC1"),
    _address("UNIT 2, 5", "P2", "LOC1"),  # wrong: this is unit 1
    _address("UNIT 3, 5", "P3", "LOC1"),  # wrong, but NBN has no unit 3
    _address("9", "P9", "LOC9"),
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
        return {"suggestions": [{"id": loc_id, "formattedAddress": address} for loc_id, (address, _) in NBN.items()]}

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
    assert requests_sent == []  # all FTTP


def test_recheck_corrects_shared_loc_ids(requests_sent):
    results = _process(recheck_matches=True)
    assert results == {
        "P1": ("LOC1", "FTTP", "exact"),
        "P2": ("LOC2", "FTTB", "exact"),  # corrected, although it was stored as FTTP
        "P3": ("LOC1", "FTTP", "building"),  # nothing better: kept, and marked
        "P9": ("LOC9", "FTTP", None),  # not shared: still not checked
    }


def test_recheck_happens_once(requests_sent):
    _process(recheck_matches=True)
    rechecked = geojson.read_geojson_file("ACTON", "ACT")["matches_rechecked"]
    assert rechecked == datetime.now().date().isoformat()
    requests_sent.clear()
    results = _process(recheck_matches=True)
    assert not any("autocomplete" in url for url in requests_sent)
    assert results["P3"] == ("LOC1", "FTTP", "building")  # the mark is kept
    assert geojson.read_geojson_file("ACTON", "ACT")["matches_rechecked"] == rechecked


def test_generated_date_can_still_be_read_quickly():
    _process(recheck_matches=True)
    generated = geojson.get_geojson_file_generated("results/ACT/acton.geojson")
    assert generated.date() == datetime.now().date()
