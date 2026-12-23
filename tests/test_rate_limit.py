"""Tests for NBN's rate limit (Dec 2026: 403s after ~3,500 requests in 5 minutes abandoned Alkimos on every run)."""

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


def test_one_refused_address_does_not_retry_forever(clock, monkeypatch):
    """The endpoint still answers other threads, so only the per-request limit can stop the retries."""
    api = NBNApi()

    def _get(self, url, **kwargs):
        api.DETAIL_LIMITER.succeeded()
        return _response(403)

    monkeypatch.setattr("nbn.requests.Session.get", _get)
    with pytest.raises(requests.exceptions.HTTPError):
        api.get_nbn_loc_details("LOC000000000001")


def test_other_errors_are_not_retried(clock, monkeypatch):
    calls = []

    def _get(self, url, **kwargs):
        calls.append(url)
        return _response(404)

    monkeypatch.setattr("nbn.requests.Session.get", _get)
    with pytest.raises(requests.exceptions.HTTPError):
        NBNApi().get_nbn_loc_details("LOC000000000001")
    assert len(calls) == 1
