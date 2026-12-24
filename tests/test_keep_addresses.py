"""Tests that addresses are not silently dropped from the results (Nov/Dec 2026: ~165,000 were)."""

import copy
from datetime import datetime, timedelta

import geojson
import main
import pytest
import requests
import suburbs
import utils
from data import Address, Suburb
from nbn import CACHE


def _address(n: int, **kwargs) -> Address:
    return Address(name=f"{n} FAKE ST ACTON 2601", gnaf_pid=f"GNAF{n:04}", longitude=149.0, latitude=-35.0, **kwargs)


def _known(n: int, tech="FTTN") -> Address:
    return _address(n, loc_id=f"LOC{n:012}", tech=tech, upgrade="NULL_NA")


class FakeDB:
    def __init__(self, addresses):
        self.addresses = addresses

    def get_addresses(self, suburb, state):
        return copy.deepcopy(self.addresses)


@pytest.fixture(autouse=True)
def workdir(monkeypatch, tmp_path):
    """Run in an empty directory with two suburbs, Acton being the oldest."""
    monkeypatch.chdir(tmp_path)
    CACHE.clear()
    for name in ("GNAF_PID_TO_LOC", "GNAF_PID_TO_FTTP_ADDRESS", "GNAF_PID_TO_PREVIOUS_ADDRESS"):
        monkeypatch.setattr(main, name, {})
    (tmp_path / "results").mkdir()
    suburbs.write_all_suburbs(
        {"ACT": [Suburb("Acton", datetime(2026, 11, 1), 0), Suburb("Braddon", datetime(2026, 11, 2), 0)]}
    )
    yield
    CACHE.clear()


def _write(addresses, age_days=1):
    geojson.write_geojson_file("ACTON", "ACT", addresses, datetime.now() - timedelta(days=age_days))


def _read() -> dict[str, dict]:
    features = geojson.read_geojson_file("ACTON", "ACT")["features"]
    return {f["properties"]["gnaf_pid"]: f["properties"] for f in features}


def _find_nothing(monkeypatch):
    """NBN's search finds nothing for any address, and has no details for any locID."""

    def _details(self, place_id):
        response = requests.Response()
        response.status_code = 404
        raise requests.exceptions.HTTPError("404", response=response)

    monkeypatch.setattr("nbn.NBNApi.get_nbn_loc_id", lambda self, key, address, refresh=False: None)
    monkeypatch.setattr("nbn.NBNApi.get_nbn_loc_details", _details)


@pytest.mark.parametrize("age_days", [1, main.MAX_LOC_CACHE_AGE_DAYS + 1])
def test_address_nbn_cannot_find_keeps_previous_data(monkeypatch, age_days):
    """Also when the file is so old that its locIDs are looked up again."""
    _find_nothing(monkeypatch)
    _write([_known(1), _known(2, "FTTP")], age_days)
    main.process_suburb(FakeDB([_address(1), _address(2), _address(3)]), "ACT", "ACTON")
    results = _read()
    assert sorted(results) == ["GNAF0001", "GNAF0002"]  # 3 has never been found, so there is nothing to keep
    assert (results["GNAF0001"]["locID"], results["GNAF0001"]["tech"]) == ("LOC000000000001", "FTTN")


def test_incomplete_nbn_answer_keeps_previous_data(monkeypatch):
    monkeypatch.setattr("nbn.NBNApi.get_nbn_loc_details", lambda *args: {"addressDetail": {"techType": None}})
    _write([_known(1)])
    main.process_suburb(FakeDB([_address(1)]), "ACT", "ACTON")
    assert _read()["GNAF0001"]["tech"] == "FTTN"


def test_failure_tracker_stays_tripped():
    """Reservoir, 12 Dec 2026: the rate rose over 5%, 11,500 addresses were skipped, then it fell to 4.9% and the
    partial results were written."""
    failures = main.FailureTracker()
    for _ in range(main.MIN_FAILURES_TO_ABORT):
        failures.record(True)
    assert failures.too_many_failures()
    for _ in range(1000):
        failures.record(False)
    assert failures.too_many_failures()


def _lose(monkeypatch, *lost):
    """Simulate a bug that loses the data of the given addresses."""

    def _get_all_addresses(db_addresses, *args, **kwargs):
        return [a if a.gnaf_pid in lost else _known(int(a.gnaf_pid[4:])) for a in db_addresses]

    monkeypatch.setattr(main, "get_all_addresses", _get_all_addresses)


def test_refused_suburb_is_left_alone_and_moves_to_back_of_queue(monkeypatch):
    _lose(monkeypatch, "GNAF0001")
    _write([_known(n) for n in range(4)])  # a small suburb: one lost address is too many
    before = utils.read_json_file("results/ACT/acton.geojson")
    assert next(main.select_suburb(None, None)) == ("ACTON", "ACT")

    main.process_suburb(FakeDB([_address(n) for n in range(4)]), "ACT", "ACTON")

    assert utils.read_json_file("results/ACT/acton.geojson") == before
    suburbs.update_processed_dates()  # each run starts with this: it must not put the suburb back at the front
    assert [s for s, _ in main.select_suburb(None, None)] == ["BRADDON", "ACTON"]


def test_run_continues_with_next_suburb_after_refusal(monkeypatch):
    _lose(monkeypatch, "GNAF0001")
    _write([_known(n) for n in range(4)])
    monkeypatch.setattr(main, "connect_to_db", lambda args: FakeDB([_address(n) for n in range(4)]))
    monkeypatch.setattr("sys.argv", ["main.py", "-t", "60"])
    assert main.main() == 0
    assert len(geojson.read_geojson_file("BRADDON", "ACT")["features"]) == 3


def test_allow_loss_writes_anyway(monkeypatch):
    _lose(monkeypatch, "GNAF0001")
    _write([_known(n) for n in range(4)])
    main.process_suburb(FakeDB([_address(n) for n in range(4)]), "ACT", "ACTON", allow_loss=True)
    assert len(_read()) == 3


def test_allow_loss_needs_a_suburb(monkeypatch):
    monkeypatch.setattr("sys.argv", ["main.py", "--allow-loss"])
    with pytest.raises(SystemExit):
        main.main()


@pytest.mark.parametrize(
    "in_db,written,refused",
    [
        (100, 100, False),
        (100, 95, False),  # 5% of the addresses still in the DB
        (100, 94, True),
        (50, 50, False),  # G-NAF retired half of the suburb
        (49, 49, True),
        (0, 0, True),  # the DB returned nothing
    ],
)
def test_find_excessive_loss(in_db, written, refused):
    previous = [_known(n) for n in range(100)]
    problem = main.find_excessive_loss(previous, previous[:in_db], previous[:written])
    assert bool(problem) == refused


def test_duplicate_gnaf_pid_is_not_a_loss():
    """Two gnaf_pids with the same address: remove_duplicate_addresses() keeps one of them, not always the same one."""
    first, second = _known(1), _known(1)
    second.gnaf_pid = "GNAF9999"
    assert main.find_excessive_loss([first], [first, second], [second]) is None


def test_new_suburb_has_nothing_to_lose():
    assert main.find_excessive_loss([], [_address(1)], [_address(1)]) is None
