import pytest
from nbn import NBNApi, RateLimiter


@pytest.fixture(autouse=True)
def _fast_rate_limiters(monkeypatch):
    """Don't pace the canned responses used in tests, and don't let one test's 403s pause another."""
    monkeypatch.setattr(NBNApi, "LOOKUP_LIMITER", RateLimiter(per_second=1_000_000))
    monkeypatch.setattr(NBNApi, "DETAIL_LIMITER", RateLimiter(per_second=1_000_000))
