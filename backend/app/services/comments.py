"""Comments: threads one level deep, edited and deleted by their authors, hidden by moderators.

A top-level comment keeps `reply_count`. Adding and deleting a reply both write the parent,
so they conflict with a delete of the parent, and the choice between removing it and leaving
a placeholder is always made on the real number of replies.
"""

from collections.abc import Iterable
from typing import Any

from bson import ObjectId
from pymongo import ASCENDING, DESCENDING, ReturnDocument
from pymongo.asynchronous.client_session import AsyncClientSession
from pymongo.asynchronous.database import AsyncDatabase

from app.database.transactions import run_in_transaction
from app.errors import Forbidden, NotFound, Unprocessable
from app.ids import parse_object_id
from app.models.comments import (
    CommentAuthor,
    CommentCreate,
    CommentPublic,
    CommentsQuery,
    CommentStatus,
    CommentThread,
    CommentUpdate,
)
from app.models.users import Role
from app.services.events import EventDoc, get_event, require_published
from app.services.users import UserDoc
from app.utils.time import utcnow

type CommentDoc = dict[str, Any]
type Db = AsyncDatabase[dict[str, Any]]
type Names = dict[ObjectId, str]

HIDDEN = CommentStatus.HIDDEN.value
VISIBLE = CommentStatus.VISIBLE.value


def _not_found() -> NotFound:
    return NotFound("Comment not found", code="COMMENT_NOT_FOUND")


def _is_admin(user: UserDoc) -> bool:
    return user["role"] == Role.ADMIN.value


def can_moderate(event: EventDoc, user: UserDoc | None) -> bool:
    """Admins, and the organizer of this event."""
    if user is None:
        return False
    owns = user["role"] == Role.ORGANIZER.value and event["organizer_id"] == user["_id"]
    return owns or _is_admin(user)


# Serialization


async def _author_names(db: Db, docs: Iterable[CommentDoc]) -> Names:
    """Display names for a whole page of comments, with one query."""
    ids = {doc["user_id"] for doc in docs if doc["user_id"] is not None}
    cursor = db.users.find({"_id": {"$in": list(ids)}}, {"display_name": 1})
    return {user["_id"]: user["display_name"] async for user in cursor}


def _public_fields(doc: CommentDoc, names: Names) -> dict[str, Any]:
    deleted = doc["deleted_at"] is not None
    author = None
    if not deleted:
        author = CommentAuthor(id=str(doc["user_id"]), display_name=names[doc["user_id"]])
    return {
        "id": str(doc["_id"]),
        "event_id": str(doc["event_id"]),
        "parent_id": str(doc["parent_id"]) if doc["parent_id"] else None,
        "author": author,
        "body": doc["body"],
        "is_deleted": deleted,
        "is_hidden": doc["status"] == HIDDEN,
        "edited_at": doc["edited_at"],
        "created_at": doc["created_at"],
    }


async def _serialize(db: Db, doc: CommentDoc) -> CommentPublic:
    return CommentPublic(**_public_fields(doc, await _author_names(db, [doc])))


# Read


async def list_comments(
    db: Db, event_id: str, user: UserDoc | None, query: CommentsQuery
) -> tuple[list[CommentThread], int]:
    """Threads, newest first, with all their replies. Only moderators get hidden comments;
    for everyone else a hidden top-level comment takes its replies with it."""
    event = await get_event(db.events, event_id, user)
    shown: dict[str, Any] = {"event_id": event["_id"]}
    if not can_moderate(event, user):
        shown["status"] = VISIBLE
    top_level = {**shown, "parent_id": None}
    total = await db.comments.count_documents(top_level)
    parents = await (
        db.comments.find(top_level)
        .sort([("created_at", DESCENDING), ("_id", DESCENDING)])
        .skip((query.page - 1) * query.page_size)
        .limit(query.page_size)
        .to_list()
    )
    replies = await (
        db.comments.find({**shown, "parent_id": {"$in": [doc["_id"] for doc in parents]}})
        .sort([("created_at", ASCENDING), ("_id", ASCENDING)])
        .to_list()
    )
    names = await _author_names(db, [*parents, *replies])
    by_parent: dict[ObjectId, list[CommentPublic]] = {}
    for doc in replies:
        reply = CommentPublic(**_public_fields(doc, names))
        by_parent.setdefault(doc["parent_id"], []).append(reply)
    threads = [
        CommentThread(**_public_fields(doc, names), replies=by_parent.get(doc["_id"], []))
        for doc in parents
    ]
    return threads, total


async def _get_comment(db: Db, comment_id: str, user: UserDoc) -> tuple[CommentDoc, EventDoc]:
    """The comment and its event, when the caller can see both. A hidden comment, a reply
    in a hidden thread and a placeholder answer like a missing comment."""
    doc = await db.comments.find_one(
        {"_id": parse_object_id(comment_id, what="comment id"), "deleted_at": None}
    )
    if doc is None:
        raise _not_found()
    event = await get_event(db.events, str(doc["event_id"]), user)
    if not can_moderate(event, user):
        ids = [doc["_id"], doc["parent_id"]]
        if await db.comments.find_one({"_id": {"$in": ids}, "status": HIDDEN}, {"_id": 1}):
            raise _not_found()
    return doc, event


# Write


async def create_comment(
    db: Db, event_id: str, data: CommentCreate, user: UserDoc
) -> CommentPublic:
    """Comment on a published event, past or future, or answer a top-level comment."""
    event = await get_event(db.events, event_id, user)
    require_published(event)
    parent_id: ObjectId | None = None
    if data.parent_id is not None:
        parent, _ = await _get_comment(db, data.parent_id, user)
        if parent["event_id"] != event["_id"]:
            raise _not_found()
        if parent["parent_id"] is not None:
            raise Unprocessable("Replies cannot be answered", code="REPLY_TO_REPLY")
        parent_id = parent["_id"]

    async def create(session: AsyncClientSession) -> CommentDoc | None:
        if parent_id is not None:
            parent = await db.comments.update_one(
                {"_id": parent_id, "deleted_at": None},
                {"$inc": {"reply_count": 1}},
                session=session,
            )
            if parent.matched_count == 0:
                return None
        doc: CommentDoc = {
            "event_id": event["_id"],
            "user_id": user["_id"],
            "parent_id": parent_id,
            "body": data.body,
            "status": VISIBLE,
            "hidden_by": None,
            "reply_count": 0,
            "edited_at": None,
            "deleted_at": None,
            "created_at": utcnow(),
        }
        doc["_id"] = (await db.comments.insert_one(doc, session=session)).inserted_id
        return doc

    created = await run_in_transaction(db, create)
    if created is None:
        raise _not_found()
    return await _serialize(db, created)


async def update_comment(
    db: Db, comment_id: str, data: CommentUpdate, user: UserDoc
) -> CommentPublic:
    """Only the author, admins included."""
    doc, _ = await _get_comment(db, comment_id, user)
    if doc["user_id"] != user["_id"]:
        raise Forbidden("Only the author can edit this comment", code="NOT_COMMENT_AUTHOR")
    updated = await db.comments.find_one_and_update(
        {"_id": doc["_id"], "deleted_at": None},
        {"$set": {"body": data.body, "edited_at": utcnow()}},
        return_document=ReturnDocument.AFTER,
    )
    if updated is None:
        raise _not_found()
    return await _serialize(db, updated)


async def delete_comment(db: Db, comment_id: str, user: UserDoc) -> None:
    """The author or an admin. A comment with replies becomes a placeholder without its text
    and author; deleting the last reply under a placeholder removes the placeholder too."""
    doc, _ = await _get_comment(db, comment_id, user)
    if doc["user_id"] != user["_id"] and not _is_admin(user):
        raise Forbidden("Only the author can delete this comment", code="NOT_COMMENT_AUTHOR")

    async def delete(session: AsyncClientSession) -> bool:
        removed = await db.comments.delete_one(
            {"_id": doc["_id"], "deleted_at": None, "reply_count": 0}, session=session
        )
        if removed.deleted_count == 0:
            emptied = await db.comments.update_one(
                {"_id": doc["_id"], "deleted_at": None},
                {
                    "$set": {
                        "deleted_at": utcnow(),
                        "body": None,
                        "user_id": None,
                        "edited_at": None,
                    }
                },
                session=session,
            )
            return emptied.matched_count == 1
        if doc["parent_id"] is not None:
            await db.comments.update_one(
                {"_id": doc["parent_id"]}, {"$inc": {"reply_count": -1}}, session=session
            )
            await db.comments.delete_one(
                {"_id": doc["parent_id"], "deleted_at": {"$ne": None}, "reply_count": 0},
                session=session,
            )
        return True

    if not await run_in_transaction(db, delete):
        raise _not_found()


async def set_hidden(db: Db, comment_id: str, user: UserDoc, *, hidden: bool) -> CommentPublic:
    """Hide or show a comment. Doing it twice changes nothing."""
    doc, event = await _get_comment(db, comment_id, user)
    if not can_moderate(event, user):
        raise Forbidden(
            "Only the organizer of this event can moderate its comments",
            code="NOT_COMMENT_MODERATOR",
        )
    status, hidden_by = (HIDDEN, user["_id"]) if hidden else (VISIBLE, None)
    # Matches only a real change, so the first moderator stays recorded.
    await db.comments.update_one(
        {"_id": doc["_id"], "status": {"$ne": status}},
        {"$set": {"status": status, "hidden_by": hidden_by}},
    )
    current = await db.comments.find_one({"_id": doc["_id"], "deleted_at": None})
    if current is None:
        raise _not_found()
    return await _serialize(db, current)
