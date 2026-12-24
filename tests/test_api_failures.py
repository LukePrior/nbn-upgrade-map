"""Tests for handling NBN API failures (Nov 2026: TLS failures silently deleted addresses from results)."""

import copy

import main
import pytest
import requests
from data import Address
from nbn import CACHE, NBNApi


def _address(n: int) -> Address:
    return Address(name=f"{n} FAKE ST SOMEWHERE 4000", gnaf_pid=f"GNAF{n:04}", longitude=153.0, latitude=-27.0)


def _failing_get(self, url, **kwargs):
    raise requests.exceptions.SSLError("certificate verify failed: unable to get local issuer certificate")


@pytest.fixture(autouse=True)
def _reset(monkeypatch):
    CACHE.clear()
    monkeypatch.setattr(main, "GNAF_PID_TO_LOC", {})
    monkeypatch.setattr(main, "GNAF_PID_TO_FTTP_ADDRESS", {})
    monkeypatch.setattr(main, "GNAF_PID_TO_PREVIOUS_ADDRESS", {})
    yield
    CACHE.clear()


def test_https_retries_and_timeout_configured():
    nbn = NBNApi()
    adapter = nbn.session.get_adapter("https://places.nbnco.net.au/places/v1/autocomplete?query=x")
    assert adapter.max_retries.total > 0
    assert NBNApi.TIMEOUT


def test_failed_lookup_keeps_previous_data(monkeypatch):
    monkeypatch.setattr("nbn.requests.Session.get", _failing_get)
    previous = copy.copy(_address(1))
    previous.loc_id, previous.tech, previous.upgrade = "LOC000000000001", "FTTN", "FTTP_SA"
    main.GNAF_PID_TO_PREVIOUS_ADDRESS[previous.gnaf_pid] = previous

    failures = main.FailureTracker()
    out = main.get_address(NBNApi(), _address(1), failures=failures)

    assert (out.loc_id, out.tech, out.upgrade) == ("LOC000000000001", "FTTN", "FTTP_SA")
    assert (failures.attempts, failures.failures) == (1, 1)


def test_widespread_failure_aborts_suburb(monkeypatch):
    calls = []

    def _counting_failing_get(self, url, **kwargs):
        calls.append(url)
        _failing_get(self, url, **kwargs)

    monkeypatch.setattr("nbn.requests.Session.get", _counting_failing_get)
    addresses = [_address(n) for n in range(2000)]

    with pytest.raises(main.NBNApiUnavailableError):
        main.get_all_addresses(addresses, max_threads=2)
    # stops sending requests soon after the threshold instead of hammering a failing API for the whole suburb
    assert len(calls) < 200


def test_isolated_failures_do_not_abort(monkeypatch):
    def _get_loc_id(self, key, address, **kwargs):
        if address.startswith("0 "):
            raise requests.exceptions.ConnectionError("reset")
        return None  # no NBN location found: not an API failure

    monkeypatch.setattr("nbn.NBNApi.get_nbn_loc_id", _get_loc_id)
    addresses = [_address(n) for n in range(100)]
    out = main.get_all_addresses(addresses, max_threads=2)  # 1 failure in 100: must not raise
    assert len(out) == 100


def test_main_returns_error_and_does_not_write_when_api_down(monkeypatch):
    written = []
    monkeypatch.setattr(main, "select_suburb", lambda s, st: iter([("ACTON", "ACT"), ("BRADDON", "ACT")]))
    monkeypatch.setattr(main, "update_processed_dates", lambda: None)
    monkeypatch.setattr(main, "connect_to_db", lambda args: None)

    def _process_suburb(db, state, suburb, *args, **kwargs):
        raise main.NBNApiUnavailableError("50 of 50 NBN API lookups failed")

    monkeypatch.setattr(main, "process_suburb", _process_suburb)
    monkeypatch.setattr(main, "write_geojson_file", lambda *a, **k: written.append(a))
    monkeypatch.setattr("sys.argv", ["main.py", "-t", "60"])

    assert main.main() == 1
    assert written == []


def _http_error(status: int) -> requests.exceptions.HTTPError:
    response = requests.Response()
    response.status_code = status
    return requests.exceptions.HTTPError(f"{status} Client Error", response=response)


def test_retired_loc_id_is_looked_up_again(monkeypatch):
    """Dec 2026: a locID cached from the previous results started returning 404 and the suburb was abandoned forever."""
    main.GNAF_PID_TO_LOC["GNAF0001"] = "LOC000000000OLD"

    def _details(self, place_id):
        if place_id == "LOC000000000OLD":
            raise _http_error(404)
        return {"addressDetail": {"techType": "FTTP", "altReasonCode": "NULL_NA"}}

    lookups = []

    def _loc_id(self, key, address, **kwargs):
        lookups.append(kwargs["refresh"])
        return "LOC000000000NEW"

    monkeypatch.setattr("nbn.NBNApi.get_nbn_loc_details", _details)
    monkeypatch.setattr("nbn.NBNApi.get_nbn_loc_id", _loc_id)

    failures = main.FailureTracker()
    out = main.get_address(NBNApi(), _address(1), failures=failures)

    assert lookups == [True]
    assert (out.loc_id, out.tech) == ("LOC000000000NEW", "FTTP")
    assert failures.failures == 0


def test_not_found_does_not_abort_suburb(monkeypatch):
    def _details(self, place_id):
        raise _http_error(404)

    monkeypatch.setattr("nbn.NBNApi.get_nbn_loc_details", _details)
    monkeypatch.setattr("nbn.NBNApi.get_nbn_loc_id", lambda self, key, address, **kwargs: "LOC000000000001")
    previous = copy.copy(_address(1))
    previous.loc_id, previous.tech, previous.upgrade = "LOC000000000001", "FTTN", "FTTP_SA"
    main.GNAF_PID_TO_PREVIOUS_ADDRESS[previous.gnaf_pid] = previous

    addresses = [_address(n) for n in range(100)]
    out = main.get_all_addresses(addresses, max_threads=2)  # every lookup 404s: still not an outage

    assert len(out) == 100
    assert next(a for a in out if a.gnaf_pid == "GNAF0001").tech == "FTTN"  # previous data kept


def test_server_errors_still_abort_suburb(monkeypatch):
    def _details(self, place_id):
        raise _http_error(503)

    monkeypatch.setattr("nbn.NBNApi.get_nbn_loc_details", _details)
    monkeypatch.setattr("nbn.NBNApi.get_nbn_loc_id", lambda self, key, address, **kwargs: "LOC000000000001")

    with pytest.raises(main.NBNApiUnavailableError):
        main.get_all_addresses([_address(n) for n in range(100)], max_threads=2)
