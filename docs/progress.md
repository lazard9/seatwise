# Progress

Where the project stands. Update this file at the end of every work session and whenever a phase step is done. Phases are defined in [PROJECT_BRIEF.md](../PROJECT_BRIEF.md#10-phases).

## Status

| # | Phase | State |
| --- | --- | --- |
| 0 | Skeleton | Done |
| 1 | Auth and users | Done |
| 2 | Events | Done |
| 3 | Reservations | Done |
| 4 | Favorites | Done |
| 5 | Reviews | Done |
| 6 | Comments | Done |
| 7 | Reserved seating | Not started |
| 8 | Delivery | Not started |
| 9 | Polish | Not started |

## Phase 0: Skeleton (done)

- Docs: brief, conventions, decisions log.
- Backend: app factory, settings validated at startup, PyMongo async client, `/health`. 10 tests.
- Frontend: Vite, React, TypeScript, TanStack Router and Query, Tailwind, Vitest. 2 tests.
- CI: backend against MongoDB 9.0 replica set, frontend lint, test and build.

## Phase 1: Auth and users (done)

1. [x] Domain errors and the `{"detail", "code"}` error body, user model, Argon2 password hashing, users index
2. [x] Register, login, access token, `/auth/me`
3. [x] Refresh token rotation with reuse detection, logout, two-tab concurrency test
4. [x] Roles, admin routes `GET /users` and `PATCH /users/{id}/role`, a test per role; scripts for demo users and the first admin
5. [x] Frontend: API client that refreshes once on 401, auth store, session check on start, sign in, sign up and sign out, route guards, permission matrix, admin users page

At the end: 134 backend tests, 127 frontend tests.

## Phase 2: Events (done)

1. [x] Event model and rules: create, edit, get by id and slug, statuses (draft, publish, cancel), delete, slugs with Serbian transliteration, ownership, indexes. 216 backend tests
2. [x] Event fields: tags, participants, rich text description sanitized on the server. 252 backend tests
3. [x] Public list: published only (cancelled stay readable by link), filters (category, tag, city, organizer, person, date, price, seats), `when=upcoming|past`, sort, pagination, `/events/cities`, `/events/tags`. 293 backend tests
4. [x] Frontend: home page grid (3, 4 or 6 columns) with filters in the URL, archive, event page; minimal typographic design. 153 frontend tests
5. [x] Image upload pipeline: content check, pixel limit, EXIF orientation, resize, WebP without metadata; local storage and Cloudinary behind one protocol; ownership check, release of replaced images, cleanup of unused uploads. Placeholder is the category motif. 339 backend tests
6. [x] Frontend: My events (own events in every status, publish, cancel with a confirmation), event form for create and edit with the TipTap editor (h2 to h4), Belgrade times, tags with suggestions, participants, image upload with preview; "Edit event" on the event page. 216 frontend tests

At the end: 339 backend tests, 216 frontend tests.

## Phase 3: Reservations (done)

1. [x] Seed script: 14 sample events by the demo organizer, dated relative to today (`scripts.seed_events`)
2. [x] Backend: reserve with an atomic seat check in a transaction, one confirmed reservation per user and event, cancel with seat release, "my reservations", the organizer's list per event, `my_reservation` on the event page; load test with twelve requests for five seats. 382 backend tests
3. [x] Cancellation deadline per event (`cancellation_hours`: until the start, 24 or 48 hours before), chosen in the event form and shown on the event page. 392 backend tests, 217 frontend tests
4. [x] Frontend: reserve and cancel on the event page, `/me/reservations`, `/organizer/events/:id/reservations` with a status filter; links in the header and on My events. 239 frontend tests

At the end: 393 backend tests, 239 frontend tests.

## Phase 4: Favorites (done)

1. [x] Backend: `PUT` and `DELETE /me/favorites/{event_id}` (idempotent), `GET /me/favorites`, `is_favorite` on event lists and pages, favorites deleted with their event. 411 backend tests
2. [x] Fix: answers fetched as a guest are dropped after sign in and sign up
3. [x] Frontend: heart on cards and the event page with an optimistic update, `/me/favorites`, link in the header. 256 frontend tests

At the end: 411 backend tests, 256 frontend tests.

## Phase 5: Reviews (done)

1. [x] Fix: cached answers are reset whenever the user changes, also when the session expires
2. [x] Fix: backend times are whole milliseconds, so a created document and a later read agree
3. [x] Backend: create, edit, delete and list reviews, `my_review` on the event page, `rating_avg` and `rating_count` computed in the same transaction, concurrency tests. `scripts.seed_events` adds reservations for past events. 445 backend tests
4. [x] Frontend: reviews on the page of an ended event (form, edit, delete, "Show more"), rating on cards. 282 frontend tests

At the end: 445 backend tests, 282 frontend tests.

## Phase 6: Comments (done)

1. [x] Backend: threads one level deep, edit, delete with a placeholder, hide and unhide; a test for replies racing a delete; comments deleted with their event. 482 backend tests
2. [x] Frontend: comments on the event page with reply, edit, delete, hide and "Show more"; shared `TextArea`. 301 frontend tests

At the end: 482 backend tests, 301 frontend tests.

## Next step

Phase 7: reserved seating (brief, section 13). Seat layouts, seat holds with expiry, choosing seats on a seat map.

## Local environment

- MongoDB 9.0 Windows service, replica set `rs0`, `mongodb://localhost:27017/?replicaSet=rs0`.
- Python 3.14 through `uv`. Node 26 through nvm.
- Backend: `cd backend`, `uv run uvicorn app.main:create_app --factory --reload`.
- Demo accounts: `cd backend`, `uv run python -m scripts.seed_users --password <password>`.
- Sample events: `uv run python -m scripts.seed_events` (after the demo accounts).
- Images: `backend/.env` has `IMAGE_STORAGE=cloudinary` with the Cloudinary keys; set it to `local` to keep files in `backend/media`.
- Frontend: `cd frontend`, `npm run dev`.
