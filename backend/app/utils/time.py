from datetime import UTC, datetime


def utcnow() -> datetime:
    """Current time, timezone-aware UTC. Use this instead of `datetime.now()`.

    Whole milliseconds, because MongoDB drops the rest: a document returned right after
    it was written then shows the same times as when it is read later.
    """
    now = datetime.now(UTC)
    return now.replace(microsecond=now.microsecond // 1000 * 1000)
