from datetime import timedelta

from app.utils.time import utcnow


def test_utcnow_is_aware_and_keeps_only_what_mongodb_stores() -> None:
    samples = [utcnow() for _ in range(50)]

    assert all(now.utcoffset() == timedelta(0) for now in samples)
    assert all(now.microsecond % 1000 == 0 for now in samples)
