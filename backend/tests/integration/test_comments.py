"""Comments: threads, edit, delete with a placeholder, and moderation.

Rules come from brief section 6, permission rows from section 7.
"""

import asyncio
from typing import Any

import pytest
from bson import ObjectId
from httpx import AsyncClient
from pymongo.asynchronous.database import AsyncDatabase

from app.models.users import Role
from tests.helpers import bearer, login, make_user
from tests.integration.test_events import headers_for, make_event, past_times

type Db = AsyncDatabase[dict[str, Any]]
type Headers = dict[str, str]

ROLES = ["admin", "owner", "other", "attendee", "anonymous"]


async def person(client: AsyncClient, db: Db, name: str) -> Headers:
    await make_user(db, email=f"{name}@example.com", role=Role.ATTENDEE, display_name=name)
    return bearer(await login(client, f"{name}@example.com"))


async def comment(
    client: AsyncClient,
    headers: Headers,
    event: dict[str, Any],
    body: str = "See you there.",
    parent: dict[str, Any] | None = None,
) -> dict[str, Any]:
    data = {"body": body, "parent_id": parent["id"] if parent else None}
    response = await client.post(f"/events/{event['_id']}/comments", json=data, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


async def threads(
    client: AsyncClient, event: dict[str, Any], headers: Headers | None = None, **params: Any
) -> list[dict[str, Any]]:
    response = await client.get(
        f"/events/{event['_id']}/comments", params=params, headers=headers or {}
    )
    assert response.status_code == 200, response.text
    return response.json()["items"]


def bodies(items: list[dict[str, Any]]) -> list[Any]:
    """`[body, [reply bodies]]` per thread."""
    return [[item["body"], [reply["body"] for reply in item["replies"]]] for item in items]


# Create


@pytest.mark.parametrize("who", ROLES)
async def test_comment_permission_per_role(client: AsyncClient, db: Db, who: str) -> None:
    event = await make_event(db, "published")
    headers = await headers_for(client, db, who)

    response = await client.post(
        f"/events/{event['_id']}/comments", json={"body": "Hi"}, headers=headers
    )

    assert response.status_code == (401 if who == "anonymous" else 201)
    assert await db.comments.count_documents({}) == (0 if who == "anonymous" else 1)


async def test_a_comment_belongs_to_the_caller_and_is_trimmed(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "published", **past_times())
    ana = await person(client, db, "ana")

    response = await client.post(
        f"/events/{event['_id']}/comments",
        json={"body": "  <b>Hi</b>  ", "user_id": str(ObjectId()), "status": "hidden"},
        headers=ana,
    )

    body = response.json()
    assert body["body"] == "<b>Hi</b>"
    assert body["author"]["display_name"] == "ana"
    assert set(body["author"]) == {"id", "display_name"}
    assert (body["is_hidden"], body["is_deleted"], body["edited_at"]) == (False, False, None)
    assert "hidden_by" not in body
    assert await threads(client, event) == [{**body, "replies": []}]


@pytest.mark.parametrize("body", ["", "   ", "x" * 1001])
async def test_body_length(client: AsyncClient, db: Db, body: str) -> None:
    event = await make_event(db, "published")
    headers = await headers_for(client, db, "attendee")

    response = await client.post(
        f"/events/{event['_id']}/comments", json={"body": body}, headers=headers
    )

    assert response.status_code == 422


@pytest.mark.parametrize(
    ("state", "who", "status", "code"),
    [
        ("cancelled", "attendee", 409, "EVENT_CANCELLED"),
        ("draft", "owner", 409, "EVENT_NOT_PUBLISHED"),
        ("draft", "attendee", 404, "EVENT_NOT_FOUND"),
    ],
)
async def test_only_published_events_take_comments(
    client: AsyncClient, db: Db, state: str, who: str, status: int, code: str
) -> None:
    event = await make_event(db, state)
    headers = await headers_for(client, db, who)

    response = await client.post(
        f"/events/{event['_id']}/comments", json={"body": "Hi"}, headers=headers
    )

    assert (response.status_code, response.json()["code"]) == (status, code)


async def test_replies_are_one_level_deep(client: AsyncClient, db: Db) -> None:
    event, elsewhere = await make_event(db, "published"), await make_event(db, "published")
    ana = await person(client, db, "ana")
    top = await comment(client, ana, event, "top")
    reply = await comment(client, ana, event, "reply", top)

    async def answer(target: dict[str, Any], parent_id: str) -> tuple[int, str]:
        response = await client.post(
            f"/events/{target['_id']}/comments",
            json={"body": "Hi", "parent_id": parent_id},
            headers=ana,
        )
        return response.status_code, response.json()["code"]

    assert reply["parent_id"] == top["id"]
    assert await answer(event, reply["id"]) == (422, "REPLY_TO_REPLY")
    assert await answer(elsewhere, top["id"]) == (404, "COMMENT_NOT_FOUND")
    assert await answer(event, str(ObjectId())) == (404, "COMMENT_NOT_FOUND")
    assert await answer(event, "nope") == (400, "INVALID_ID")


# List


async def test_threads_newest_first_replies_oldest_first(client: AsyncClient, db: Db) -> None:
    event, other = await make_event(db, "published"), await make_event(db, "published")
    ana = await person(client, db, "ana")
    first = await comment(client, ana, event, "first")
    await comment(client, ana, event, "second")
    await comment(client, ana, event, "third")
    await comment(client, ana, event, "a", first)
    await comment(client, ana, event, "b", first)
    await comment(client, ana, other, "elsewhere")

    assert bodies(await threads(client, event, page_size=2)) == [["third", []], ["second", []]]
    assert bodies(await threads(client, event, page_size=2, page=2)) == [["first", ["a", "b"]]]
    body = (await client.get(f"/events/{event['_id']}/comments")).json()
    assert body["total"] == 3


async def test_comments_of_a_hidden_event_are_hidden(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "draft")

    assert (await client.get(f"/events/{event['_id']}/comments")).status_code == 404


# Edit and delete


async def test_the_author_edits(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "published")
    ana = await person(client, db, "ana")
    mine = await comment(client, ana, event)

    response = await client.put(f"/comments/{mine['id']}", json={"body": " New "}, headers=ana)

    assert response.status_code == 200
    body = response.json()
    assert body["body"] == "New"
    assert body["edited_at"] is not None
    assert body["created_at"] == mine["created_at"]


# Someone else's comment: only an admin may delete it, and nobody may edit it.
@pytest.mark.parametrize(
    ("who", "edit", "delete"),
    [
        ("admin", 403, 204),
        ("owner", 403, 403),
        ("other", 403, 403),
        ("attendee", 403, 403),
        ("anonymous", 401, 401),
    ],
)
async def test_someone_elses_comment_per_role(
    client: AsyncClient, db: Db, who: str, edit: int, delete: int
) -> None:
    event = await make_event(db, "published")
    theirs = await comment(client, await person(client, db, "ana"), event)
    headers = await headers_for(client, db, who)
    url = f"/comments/{theirs['id']}"

    edited = await client.put(url, json={"body": "Mine now"}, headers=headers)
    deleted = await client.delete(url, headers=headers)

    assert (edited.status_code, deleted.status_code) == (edit, delete)
    if edit == 403:
        assert edited.json()["code"] == "NOT_COMMENT_AUTHOR"
    assert bodies(await threads(client, event)) == ([] if delete == 204 else [[theirs["body"], []]])


@pytest.mark.parametrize("who", ["admin", "owner", "other", "attendee"])
async def test_own_comment_per_role(client: AsyncClient, db: Db, who: str) -> None:
    event = await make_event(db, "published")
    headers = await headers_for(client, db, who)
    url = f"/comments/{(await comment(client, headers, event))['id']}"

    assert (await client.put(url, json={"body": "New"}, headers=headers)).status_code == 200
    assert (await client.delete(url, headers=headers)).status_code == 204
    assert await db.comments.count_documents({}) == 0


async def test_a_deleted_comment_with_replies_leaves_a_placeholder(
    client: AsyncClient, db: Db
) -> None:
    event = await make_event(db, "published")
    ana, marko = await person(client, db, "ana"), await person(client, db, "marko")
    top = await comment(client, ana, event, "secret")
    reply = await comment(client, marko, event, "reply", top)
    url = f"/comments/{top['id']}"

    assert (await client.delete(url, headers=ana)).status_code == 204

    [thread] = await threads(client, event)
    assert (thread["is_deleted"], thread["body"], thread["author"]) == (True, None, None)
    assert [r["body"] for r in thread["replies"]] == ["reply"]
    stored = await db.comments.find_one({"_id": ObjectId(top["id"])})
    assert stored is not None
    assert (stored["body"], stored["user_id"]) == (None, None)
    # The placeholder takes no more actions.
    admin = await headers_for(client, db, "admin")
    assert (await client.put(url, json={"body": "x"}, headers=ana)).status_code == 404
    assert (await client.delete(url, headers=admin)).status_code == 404
    assert (await client.post(f"{url}/hide", headers=admin)).status_code == 404
    answer = {"body": "late", "parent_id": top["id"]}
    response = await client.post(f"/events/{event['_id']}/comments", json=answer, headers=ana)
    assert response.status_code == 404

    # Without its last reply the placeholder has no reason to stay.
    await client.delete(f"/comments/{reply['id']}", headers=marko)
    assert await db.comments.count_documents({}) == 0


async def test_deleting_a_reply_keeps_a_living_parent(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "published")
    ana = await person(client, db, "ana")
    top = await comment(client, ana, event, "top")
    reply = await comment(client, ana, event, "reply", top)

    await client.delete(f"/comments/{reply['id']}", headers=ana)

    assert bodies(await threads(client, event)) == [["top", []]]
    # Counted down, so the parent is now removed and not turned into a placeholder.
    await client.delete(f"/comments/{top['id']}", headers=ana)
    assert await db.comments.count_documents({}) == 0


async def test_replies_racing_a_delete_never_lose_their_parent(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "published")
    ana = await person(client, db, "ana")

    for _ in range(5):
        top = await comment(client, ana, event, "top")
        answer = {"body": "reply", "parent_id": top["id"]}
        deleted, *replies = await asyncio.gather(
            client.delete(f"/comments/{top['id']}", headers=ana),
            *(
                client.post(f"/events/{event['_id']}/comments", json=answer, headers=ana)
                for _ in range(4)
            ),
        )

        assert deleted.status_code == 204
        assert {r.status_code for r in replies} <= {201, 404}
        kept = sum(r.status_code == 201 for r in replies)
        parent_id = ObjectId(top["id"])
        assert await db.comments.count_documents({"parent_id": parent_id}) == kept
        parent = await db.comments.find_one({"_id": parent_id})
        if kept:
            assert parent is not None
            assert parent["deleted_at"] is not None
            assert parent["reply_count"] == kept
        else:
            assert parent is None


# Moderation


@pytest.mark.parametrize(
    ("who", "status"),
    [("admin", 200), ("owner", 200), ("other", 403), ("attendee", 403), ("anonymous", 401)],
)
async def test_hide_and_unhide_per_role(client: AsyncClient, db: Db, who: str, status: int) -> None:
    event = await make_event(db, "published")
    theirs = await comment(client, await person(client, db, "ana"), event)
    headers = await headers_for(client, db, who)
    url = f"/comments/{theirs['id']}"

    hidden = await client.post(f"{url}/hide", headers=headers)
    assert hidden.status_code == status
    if status == 403:
        assert hidden.json()["code"] == "NOT_COMMENT_MODERATOR"
    assert len(await threads(client, event)) == (0 if status == 200 else 1)

    shown = await client.post(f"{url}/unhide", headers=headers)
    assert shown.status_code == status
    assert len(await threads(client, event)) == 1


async def test_only_moderators_see_hidden_comments(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "published")
    ana = await person(client, db, "ana")
    everyone = {who: await headers_for(client, db, who) for who in ROLES} | {"author": ana}
    top = await comment(client, ana, event, "top")
    reply = await comment(client, ana, event, "reply", top)
    moderators = {"admin", "owner"}

    await client.post(f"/comments/{reply['id']}/hide", headers=everyone["owner"])
    for who, headers in everyone.items():
        expected = [["top", ["reply"] if who in moderators else []]]
        assert bodies(await threads(client, event, headers)) == expected, who

    # A hidden top-level comment takes its thread with it.
    await client.post(f"/comments/{reply['id']}/unhide", headers=everyone["owner"])
    hidden = await client.post(f"/comments/{top['id']}/hide", headers=everyone["owner"])
    assert hidden.json()["is_hidden"] is True
    for who, headers in everyone.items():
        expected = [["top", ["reply"]]] if who in moderators else []
        assert bodies(await threads(client, event, headers)) == expected, who

    # Its author can no longer act on it, nor on the reply under it.
    for item in (top, reply):
        url = f"/comments/{item['id']}"
        assert (await client.put(url, json={"body": "x"}, headers=ana)).status_code == 404
        assert (await client.delete(url, headers=ana)).status_code == 404


async def test_hiding_twice_keeps_the_first_moderator(client: AsyncClient, db: Db) -> None:
    event = await make_event(db, "published")
    theirs = await comment(client, await person(client, db, "ana"), event)
    url = f"/comments/{theirs['id']}"

    await client.post(f"{url}/hide", headers=await headers_for(client, db, "owner"))
    admin = await headers_for(client, db, "admin")
    assert (await client.post(f"{url}/hide", headers=admin)).status_code == 200

    stored = await db.comments.find_one({})
    assert stored is not None
    assert stored["hidden_by"] == event["organizer_id"]
    await client.post(f"{url}/unhide", headers=admin)
    stored = await db.comments.find_one({})
    assert stored is not None
    assert stored["hidden_by"] is None


async def test_unknown_and_invalid_ids(client: AsyncClient, db: Db) -> None:
    headers = await headers_for(client, db, "admin")

    for comment_id, status in ((ObjectId(), 404), ("nope", 400)):
        url = f"/comments/{comment_id}"
        assert (await client.put(url, json={"body": "x"}, headers=headers)).status_code == status
        assert (await client.delete(url, headers=headers)).status_code == status
        assert (await client.post(f"{url}/hide", headers=headers)).status_code == status
        assert (await client.post(f"{url}/unhide", headers=headers)).status_code == status


async def test_deleting_an_event_deletes_its_comments(client: AsyncClient, db: Db) -> None:
    event, other = await make_event(db, "published"), await make_event(db, "published")
    admin = await headers_for(client, db, "admin")
    await comment(client, admin, event)
    await comment(client, admin, other)

    assert (await client.delete(f"/events/{event['_id']}", headers=admin)).status_code == 204

    assert [row["event_id"] async for row in db.comments.find()] == [other["_id"]]
