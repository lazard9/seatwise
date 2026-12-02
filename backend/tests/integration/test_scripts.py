import io
import sys
from typing import Any

import pytest
from httpx import AsyncClient
from pymongo.asynchronous.database import AsyncDatabase

from app.models.users import Role
from scripts.seed_events import SAMPLES, print_results, seed_attendance, seed_events
from scripts.seed_users import DEMO_USERS, seed_users
from scripts.set_role import set_role
from tests.helpers import DEFAULT_PASSWORD, bearer, login, make_user

type Db = AsyncDatabase[dict[str, Any]]


async def test_seed_creates_one_account_per_role_that_can_sign_in(
    client: AsyncClient, db: Db
) -> None:
    results = await seed_users(db, DEFAULT_PASSWORD)

    assert [outcome for _, outcome in results] == ["created"] * 3
    for email, _, role in DEMO_USERS:
        stored = await db.users.find_one({"email": email})
        assert stored is not None
        assert stored["role"] == role.value
        assert await login(client, email)


async def test_seed_twice_keeps_passwords_and_restores_roles(client: AsyncClient, db: Db) -> None:
    await seed_users(db, DEFAULT_PASSWORD)
    await db.users.update_one({"email": "admin@example.com"}, {"$set": {"role": "attendee"}})

    results = await seed_users(db, "a-different-password")

    assert [outcome for _, outcome in results] == ["exists"] * 3
    assert await db.users.count_documents({}) == 3
    admin = await db.users.find_one({"email": "admin@example.com"})
    assert admin is not None
    assert admin["role"] == "admin"
    assert await login(client, "admin@example.com", DEFAULT_PASSWORD)


async def test_set_role_promotes_an_existing_account(db: Db) -> None:
    await make_user(db, email="ana@example.com")

    assert await set_role(db, " Ana@Example.com ", Role.ADMIN) is True

    stored = await db.users.find_one({"email": "ana@example.com"})
    assert stored is not None
    assert stored["role"] == "admin"


async def test_set_role_reports_an_unknown_email(db: Db) -> None:
    assert await set_role(db, "nobody@example.com", Role.ADMIN) is False


async def test_seed_events_needs_the_demo_organizer(db: Db) -> None:
    with pytest.raises(LookupError, match="seed_users"):
        await seed_events(db)


async def test_seed_events_creates_listed_drafts_and_past_events(
    client: AsyncClient, db: Db
) -> None:
    await seed_users(db, DEFAULT_PASSWORD)

    results = await seed_events(db)

    assert [outcome for _, outcome in results] == ["created"] * len(SAMPLES)
    upcoming = (await client.get("/events", params={"page_size": 50})).json()
    past = (await client.get("/events", params={"when": "past"})).json()
    drafts = [s for s in SAMPLES if not s.publish]
    in_past = [s for s in SAMPLES if s.day < 0]
    assert upcoming["total"] == len(SAMPLES) - len(drafts) - len(in_past)
    assert past["total"] == len(in_past)
    assert await db.events.count_documents({"status": "draft"}) == len(drafts)


async def test_seed_events_twice_skips_existing_titles(db: Db) -> None:
    await seed_users(db, DEFAULT_PASSWORD)
    await seed_events(db)

    results = await seed_events(db)

    assert {outcome for _, outcome in results} == {"exists"}
    assert await db.events.count_documents({}) == len(SAMPLES)


async def test_seed_attendance_twice_lets_the_attendee_review(client: AsyncClient, db: Db) -> None:
    await seed_users(db, DEFAULT_PASSWORD)
    await seed_events(db)

    await seed_attendance(db)
    await seed_attendance(db)

    past = (await client.get("/events", params={"when": "past", "sort": "latest"})).json()["items"]
    assert [event["seats_taken"] for event in past] == [2, 2]
    assert [event["rating_count"] for event in past] == [1, 0]
    headers = bearer(await login(client, "attendee@example.com"))
    response = await client.post(
        f"/events/{past[0]['id']}/reviews", json={"rating": 5}, headers=headers
    )
    assert response.status_code == 201


def test_seed_events_report_survives_a_windows_console(monkeypatch: pytest.MonkeyPatch) -> None:
    """A Windows console pipe encodes as cp1252, which has no "č"."""
    raw = io.BytesIO()
    console = io.TextIOWrapper(raw, encoding="cp1252")
    monkeypatch.setattr(sys, "stdout", console)

    print_results([("Večer kantautora", "created")])

    console.flush()
    assert "Večer kantautora" in raw.getvalue().decode("utf-8")
