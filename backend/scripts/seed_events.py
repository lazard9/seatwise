"""Create sample events for local development, owned by the demo organizer.

    uv run python -m scripts.seed_users --password <password>   # first, once
    uv run python -m scripts.seed_events

Running it again is safe: an event whose title the organizer already has is skipped.
Dates are relative to today, so a fresh run always gives upcoming events. Two events
are moved into the past afterwards, so the archive has something to show. The demo
attendee and admin get a reservation for each past one, so reviews can be tried; the
admin has already reviewed one.
"""

import asyncio
import contextlib
import io
import sys
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any

from pymongo.asynchronous.client_session import AsyncClientSession
from pymongo.asynchronous.database import AsyncDatabase

from app.database.transactions import run_in_transaction
from app.errors import Conflict
from app.models.events import Category, EventWrite, ParticipantWrite
from app.models.reviews import ReviewWrite
from app.services.events import create_event, publish_event
from app.services.reviews import create_review
from app.utils.time import utcnow
from scripts._db import open_database

ORGANIZER_EMAIL = "organizer@example.com"
ADMIN_EMAIL = "admin@example.com"
ATTENDEE_EMAIL = "attendee@example.com"

type Db = AsyncDatabase[dict[str, Any]]


@dataclass(frozen=True)
class Sample:
    title: str
    category: Category
    city: str
    venue: str
    # Days from today; negative means it already took place.
    day: int
    # Start in UTC: 18:00 is 19:00 or 20:00 in Belgrade.
    hour: int
    hours: int
    capacity: int
    price: float
    text: str
    tags: list[str] = field(default_factory=list)
    people: list[tuple[str, str | None]] = field(default_factory=list)
    publish: bool = True
    cancellation_hours: int = 0


SAMPLES = [
    Sample(
        "Jazz u podrumu",
        Category.MUSIC,
        "Novi Sad",
        "Studio M",
        3,
        19,
        3,
        120,
        1500,
        "Trio svira standarde i autorske kompozicije.",
        ["jazz", "uživo"],
        [("Marija Ilić", "performer"), ("Stefan Kovač", "performer")],
    ),
    Sample(
        "Večer kantautora",
        Category.MUSIC,
        "Beograd",
        "Dom omladine",
        6,
        18,
        3,
        300,
        1800,
        "Pet autora, po tri pesme, bez razglasa koji preglasno svira.",
        ["kantautor", "uživo"],
        [("Ana Petrović", "performer")],
    ),
    Sample(
        "Mala sala: Ujka Vanja",
        Category.THEATRE,
        "Beograd",
        "Atelje 212",
        9,
        18,
        2,
        80,
        1200,
        "Čehov u maloj sali, publika na dva metra od glumaca.",
        ["drama", "klasika"],
        [("Jelena Marković", "director")],
        cancellation_hours=24,
    ),
    Sample(
        "Kako radi gradski saobraćaj",
        Category.TALK,
        "Novi Sad",
        "Kulturni centar",
        4,
        17,
        2,
        60,
        0,
        "Predavanje sa podacima o linijama, kašnjenjima i gužvama.",
        ["urbanizam", "predavanje"],
        [("Petar Jovanović", "speaker")],
    ),
    Sample(
        "Radionica keramike",
        Category.WORKSHOP,
        "Subotica",
        "Atelje Glina",
        11,
        9,
        4,
        12,
        3500,
        "Rad na točku za početnike. Glina i pečenje su uključeni.",
        ["keramika", "radionica"],
        [("Milica Horvat", "speaker")],
        cancellation_hours=48,
    ),
    Sample(
        "Noćna trka kroz Petrovaradin",
        Category.SPORT,
        "Novi Sad",
        "Petrovaradinska tvrđava",
        14,
        19,
        2,
        500,
        900,
        "Staza od 5 km kroz tunele i bedeme. Lampa je obavezna.",
        ["trčanje"],
    ),
    Sample(
        "Festival uličnih svirača",
        Category.FESTIVAL,
        "Niš",
        "Tvrđava",
        20,
        14,
        8,
        2000,
        0,
        "Ceo dan svirke na četiri mesta u tvrđavi.",
        ["festival", "uživo", "besplatno"],
    ),
    Sample(
        "Uvod u Python",
        Category.WORKSHOP,
        "Beograd",
        "Startit centar",
        8,
        16,
        3,
        25,
        2000,
        "Prvi koraci: promenljive, petlje, funkcije. Ponesi laptop.",
        ["programiranje", "radionica"],
        [("Nikola Stanić", "speaker")],
    ),
    Sample(
        "Kamerni koncert",
        Category.MUSIC,
        "Kragujevac",
        "Knjaževsko-srpski teatar",
        16,
        18,
        2,
        150,
        1000,
        "Gudački kvartet: Haydn i Šostakovič.",
        ["klasika", "uživo"],
        [("Kvartet Morava", "performer")],
    ),
    Sample(
        "Stand-up veče",
        Category.OTHER,
        "Novi Sad",
        "Kafe Kult",
        2,
        19,
        2,
        70,
        800,
        "Četiri komičara, novi materijal.",
        ["humor"],
    ),
    Sample(
        "Poslednja mesta: improvizacija",
        Category.THEATRE,
        "Beograd",
        "Bitef teatar",
        5,
        18,
        2,
        4,
        1500,
        "Mala predstava sa četiri mesta, da se proba pun događaj.",
        ["improvizacija"],
    ),
    Sample(
        "Nacrt: zimski bazar",
        Category.FESTIVAL,
        "Novi Sad",
        "Spens",
        30,
        9,
        9,
        1000,
        0,
        "Još nije objavljeno; vidi se samo organizatoru.",
        ["bazar"],
        publish=False,
    ),
    Sample(
        "Prošlonedeljni koncert",
        Category.MUSIC,
        "Beograd",
        "Kombank dvorana",
        -6,
        18,
        3,
        400,
        2500,
        "Koncert koji je već održan, za arhivu i kasnije ocene.",
        ["uživo"],
        [("Ana Petrović", "performer")],
    ),
    Sample(
        "Prošlomesečno predavanje",
        Category.TALK,
        "Novi Sad",
        "Kulturni centar",
        -25,
        17,
        2,
        60,
        0,
        "Predavanje koje je već održano.",
        ["predavanje"],
        [("Petar Jovanović", "speaker")],
    ),
]


def _start(now: datetime, sample: Sample) -> datetime:
    return (now + timedelta(days=sample.day)).replace(
        hour=sample.hour, minute=0, second=0, microsecond=0
    )


async def seed_events(db: Db, now: datetime | None = None) -> list[tuple[str, str]]:
    """Return (title, "created" | "exists") per sample event."""
    now = now or utcnow()
    organizer = await db.users.find_one({"email": ORGANIZER_EMAIL})
    if organizer is None:
        raise LookupError(f"{ORGANIZER_EMAIL} does not exist; run scripts.seed_users first")

    results = []
    for sample in SAMPLES:
        if await db.events.find_one({"organizer_id": organizer["_id"], "title": sample.title}):
            results.append((sample.title, "exists"))
            continue
        starts = _start(now, sample)
        past = starts <= now
        if past:
            # The API only creates future events; this one is moved back once it exists.
            starts += timedelta(days=60)
        data = EventWrite(
            title=sample.title,
            description=f"<p>{sample.text}</p>",
            category=sample.category,
            city=sample.city,
            venue=sample.venue,
            starts_at=starts,
            ends_at=starts + timedelta(hours=sample.hours),
            capacity=sample.capacity,
            price=sample.price,
            cancellation_hours=sample.cancellation_hours,
            tags=sample.tags,
            participants=[ParticipantWrite(name=name, role=role) for name, role in sample.people],
        )
        event = await create_event(db, data, organizer)
        if sample.publish:
            await publish_event(db.events, str(event["_id"]), organizer)
        if past:
            real_start = _start(now, sample)
            await db.events.update_one(
                {"_id": event["_id"]},
                {
                    "$set": {
                        "starts_at": real_start,
                        "ends_at": real_start + timedelta(hours=sample.hours),
                    }
                },
            )
        results.append((sample.title, "created"))
    return results


async def _attend(db: Db, event: dict[str, Any], user: dict[str, Any]) -> None:
    """A confirmed reservation for an event the API no longer takes reservations for."""

    async def reserve(session: AsyncClientSession) -> None:
        key = {"event_id": event["_id"], "user_id": user["_id"]}
        if await db.reservations.find_one(key, session=session):
            return
        await db.reservations.insert_one(
            {
                **key,
                "seats": 1,
                "status": "confirmed",
                "created_at": event["starts_at"] - timedelta(days=3),
                "cancelled_at": None,
                "cancelled_by": None,
            },
            session=session,
        )
        await db.events.update_one(
            {"_id": event["_id"]}, {"$inc": {"seats_taken": 1}}, session=session
        )

    await run_in_transaction(db, reserve)


async def seed_attendance(db: Db) -> None:
    """Reservations for the past sample events, and one review by the admin. Safe to repeat."""
    organizer = await db.users.find_one({"email": ORGANIZER_EMAIL})
    attendee = await db.users.find_one({"email": ATTENDEE_EMAIL})
    admin = await db.users.find_one({"email": ADMIN_EMAIL})
    if organizer is None or attendee is None or admin is None:
        raise LookupError("A demo account is missing; run scripts.seed_users first")
    past = [sample.title for sample in SAMPLES if sample.day < 0]
    for title in past:
        event = await db.events.find_one(
            {"organizer_id": organizer["_id"], "title": title, "status": "published"}
        )
        if event is None:
            continue
        await _attend(db, event, attendee)
        await _attend(db, event, admin)
        if title == past[0]:
            review = ReviewWrite(rating=4, text="Odličan zvuk, malo tesno u prvim redovima.")
            with contextlib.suppress(Conflict):
                await create_review(db, str(event["_id"]), review, admin)


def print_results(results: list[tuple[str, str]]) -> None:
    # A Windows console pipe encodes as cp1252, which has no Serbian letters.
    if isinstance(sys.stdout, io.TextIOWrapper):
        sys.stdout.reconfigure(encoding="utf-8")
    for title, outcome in results:
        print(f"{outcome:8} {title}")


async def main() -> None:
    async with open_database() as db:
        try:
            results = await seed_events(db)
            await seed_attendance(db)
        except LookupError as exc:
            raise SystemExit(str(exc)) from exc
    print_results(results)


if __name__ == "__main__":
    asyncio.run(main())
