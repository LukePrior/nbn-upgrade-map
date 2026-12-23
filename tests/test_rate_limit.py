"""Tests for NBN's rate limit (Dec 2026: 403s after 4,500 requests in 5 minutes abandoned Alkimos on every run)."""

import main
import nbn
import pytest
import requests
from data import Address
from nbn import CACHE, NBNApi, RateLimiter


class FakeClock:
    """Replaces the time module in nbn.py: sleeping just moves the clock."""

    def __init__(self):
        self.now = 1000.0

    def monotonic(self):
        return self.now

    def sleep(self, seconds):
        self.now += seconds


@pytest.fixture
def clock(monkeypatch):
    fake = FakeClock()
    monkeypatch.setattr(nbn, "time", fake)
    monkeypatch.setattr(main, "GNAF_PID_TO_LOC", {})
    monkeypatch.setattr(main, "GNAF_PID_TO_FTTP_ADDRESS", {})
    monkeypatch.setattr(main, "GNAF_PID_TO_PREVIOUS_ADDRESS", {})
    CACHE.clear()
    yield fake
    CACHE.clear()


def _response(status: int, body: bytes = b"{}") -> requests.Response:
    response = requests.Response()
    response.status_code = status
    response._content = body
    return response


DETAILS = b'{"addressDetail": {"techType": "FTTN", "altReasonCode": "FTTP_SA"}}'


def test_requests_are_paced(clock):
    limiter = RateLimiter(per_second=10)
    for _ in range(101):
        limiter.wait()
    assert clock.now - 1000 == pytest.approx(10)


def test_block_during_pacing_sleep_postpones_request(clock, monkeypatch):
    """A thread already waiting for its slot must also observe a pause that starts while it sleeps."""
    limiter = RateLimiter(per_second=10, pause=30)
    limiter.wait()
    real_sleep = clock.sleep
    slept = []

    def _sleep(seconds):
        if not slept:
            limiter.blocked()  # another thread gets a 403 while this one sleeps
        slept.append(seconds)
        real_sleep(seconds)

    monkeypatch.setattr(clock, "sleep", _sleep)
    limiter.wait()
    assert clock.now - 1000 >= 30


def test_waits_out_a_block(clock, monkeypatch):
    """A suburb that hits the rate limit is completed once the block clears, with no failures."""
    calls = []

    def _get(self, url, **kwargs):
        calls.append(clock.now)
        blocked = len(calls) > 50 and clock.now < 1060
        return _response(403) if blocked else _response(200, DETAILS)

    monkeypatch.setattr("nbn.requests.Session.get", _get)
    monkeypatch.setattr(main, "GNAF_PID_TO_LOC", {f"GNAF{n}": f"LOC{n:012}" for n in range(200)})
    addresses = [Address(name=f"{n} FAKE ST", gnaf_pid=f"GNAF{n}", longitude=1.0, latitude=1.0) for n in range(200)]

    out = main.get_all_addresses(addresses, max_threads=1)

    assert [a.tech for a in out] == ["FTTN"] * 200
    assert len(calls) < 210  # paused during the block instead of hammering


def test_long_block_is_an_outage(clock, monkeypatch):
    calls = []

    def _get(self, url, **kwargs):
        calls.append(url)
        return _response(403)

    monkeypatch.setattr("nbn.requests.Session.get", _get)
    monkeypatch.setattr(main, "GNAF_PID_TO_LOC", {f"GNAF{n}": f"LOC{n:012}" for n in range(200)})
    addresses = [Address(name=f"{n} FAKE ST", gnaf_pid=f"GNAF{n}", longitude=1.0, latitude=1.0) for n in range(200)]

    with pytest.raises(main.NBNApiUnavailableError):
        main.get_all_addresses(addresses, max_threads=1)

    assert clock.now - 1000 < 900  # gives up in minutes: later addresses don't each wait again
    assert len(calls) < 60


def test_one_refused_address_gives_up_quickly(clock, monkeypatch):
    """NBN refuses one address but answers the others: don't keep pausing every thread for it."""
    calls = []

    def _get(self, url, **kwargs):
        if url.endswith("REFUSED"):
            calls.append(url)
            NBNApi().get_nbn_data_json(NBNApi.DETAIL_URL + "LOCOTHER")  # another thread's request is answered
            return _response(403)
        return _response(200, DETAILS)

    monkeypatch.setattr("nbn.requests.Session.get", _get)
    with pytest.raises(requests.exceptions.HTTPError):
        NBNApi().get_nbn_loc_details("LOCREFUSED")
    assert len(calls) <= 4
    assert clock.now - 1000 <= 120


@pytest.mark.parametrize("ending", ["not found", "timeout"])
def test_earlier_block_does_not_make_a_later_one_an_outage(clock, monkeypatch, ending):
    """A block whose retry ended without a success must not leave its start time behind."""
    replies = [403, ending, 403, 200]

    def _get(self, url, **kwargs):
        reply = replies.pop(0)
        if reply == "timeout":
            raise requests.exceptions.ReadTimeout("timed out")
        return _response(404 if reply == "not found" else reply, DETAILS)

    monkeypatch.setattr("nbn.requests.Session.get", _get)
    with pytest.raises(requests.exceptions.RequestException):
        NBNApi().get_nbn_loc_details("LOC000000000001")
    clock.now += 3600
    details = NBNApi().get_nbn_loc_details("LOC000000000002")  # waits out the new block
    assert details["addressDetail"]["techType"] == "FTTN"


def test_other_errors_are_not_retried(clock, monkeypatch):
    calls = []

    def _get(self, url, **kwargs):
        calls.append(url)
        return _response(404)

    monkeypatch.setattr("nbn.requests.Session.get", _get)
    with pytest.raises(requests.exceptions.HTTPError):
        NBNApi().get_nbn_loc_details("LOC000000000001")
    assert len(calls) == 1
