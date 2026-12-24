"""Tests for how a suburb's addresses are shared between threads."""

import threading

import main
import pytest
from data import Address


@pytest.fixture(autouse=True)
def _reset(monkeypatch):
    monkeypatch.setattr(main, "GNAF_PID_TO_LOC", {})
    monkeypatch.setattr(main, "GNAF_PID_TO_FTTP_ADDRESS", {})
    monkeypatch.setattr(main, "GNAF_PID_TO_PREVIOUS_ADDRESS", {})


def _addresses(count: int) -> list[Address]:
    return [Address(name=f"{n} FAKE ST", gnaf_pid=f"GNAF{n}", longitude=1.0, latitude=1.0) for n in range(count)]


def test_small_suburb_uses_all_threads(monkeypatch):
    """The barrier only opens once 5 lookups are in progress at the same time."""
    barrier = threading.Barrier(5)

    def _get_loc_id(self, key, address, refresh=False):
        barrier.wait(timeout=5)

    monkeypatch.setattr("nbn.NBNApi.get_nbn_loc_id", _get_loc_id)
    main.get_all_addresses(_addresses(20), max_threads=5)
    assert not barrier.broken


def test_order_is_kept_and_connections_are_reused(monkeypatch):
    apis = set()

    def _get_loc_id(self, key, address, refresh=False):
        apis.add(self)

    monkeypatch.setattr("nbn.NBNApi.get_nbn_loc_id", _get_loc_id)
    addresses = _addresses(500)
    out = main.get_all_addresses(addresses, max_threads=4)
    assert [a.gnaf_pid for a in out] == [a.gnaf_pid for a in addresses]
    assert len(apis) <= 4
