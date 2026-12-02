# Seatwise

[![CI](https://github.com/lazard9/seatwise/actions/workflows/ci.yml/badge.svg)](https://github.com/lazard9/seatwise/actions/workflows/ci.yml)

An events platform. Organizers publish events; attendees discover them, reserve seats, save favorites, comment, and review events they attended.

The project is built around the problems the domain forces:

- **Capacity under concurrency:** two people cannot take the last seat.
- **Integrity across collections:** a reservation, its event's seat count, and a cancellation always agree.
- **Rules that depend on time and history:** you can review only an event you attended, after it ended.
- **Moderation:** comments written by one user, hidden by another.

> **Status:** phase 1 done: sign up, sign in with refresh rotation, sign out, roles and the admin users page. Phases 1 and 2 done (auth, events with image uploads, organizer pages). Phase 3 (reservations) done: reserving with an atomic seat check, cancelling until the event's deadline, "my reservations" and the organizer's list. Phase 4 (favorites) done. Phase 5 (reviews) done. Phase 6 (comments) done. See [docs/progress.md](docs/progress.md) for where the work stands and [PROJECT_BRIEF.md](PROJECT_BRIEF.md) for the full specification.

## Stack

| Layer | Choice |
| --- | --- |
| Backend | Python 3.14, FastAPI, PyMongo (async), Pydantic, PyJWT, Argon2, Pillow, uv |
| Frontend | React, TypeScript, Vite, TanStack Router, TanStack Query, Zustand, React Hook Form, Zod, Tailwind CSS |
| Database | MongoDB 9.0 as a single-node replica set (transactions) |
| Tests | pytest + httpx, Vitest + Testing Library |
| Delivery | Docker Compose for production, GitHub Actions |

## API

Interactive docs: <http://localhost:8000/docs>. Errors from business rules have a stable body, `{"detail": "...", "code": "..."}`; clients branch on `code`.

### Auth

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/auth/register` | Body `{email, password, display_name}`. 201 with the user; role is always `attendee`. 409 `EMAIL_TAKEN` |
| POST | `/auth/login` | Body `{email, password}`. 200 with `access_token` (15 minutes), `expires_in` and the user, and sets the refresh cookie. 401 `INVALID_CREDENTIALS` |
| POST | `/auth/refresh` | No body; reads the refresh cookie. 200 with a new access token and the user, and replaces the cookie. 401 `NOT_AUTHENTICATED`, `INVALID_REFRESH_TOKEN` or `REFRESH_TOKEN_REUSED`, and clears the cookie |
| POST | `/auth/logout` | 204. Ends this session only (other devices stay signed in) and clears the cookie. Needs no access token |
| GET | `/auth/me` | The signed-in user. Needs `Authorization: Bearer <token>` |

401 codes for the access token: `NOT_AUTHENTICATED` (no token), `INVALID_TOKEN`, `TOKEN_EXPIRED`. The role is read from the database on every request, never from the token.

The refresh token lives in the `seatwise_refresh` cookie: `HttpOnly`, `SameSite=Lax`, path `/auth`, 7 days, `Secure` when `REFRESH_COOKIE_SECURE=true`. Each refresh replaces it. A replaced token sent again more than 10 seconds later means it was copied, so that session is closed. Clients call `/auth/refresh` on start to restore a session, and again when the access token expires.

Field rules: email is stored lowercased; password 8 to 128 characters; display name 2 to 50 characters.

### Users (admin only)

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/users` | Newest first. Query: `page` (from 1), `page_size` (1 to 100, default 20), `role`, `search` (email or display name, ignores case). Returns `{items, total, page, page_size}` |
| PATCH | `/users/{id}/role` | Body `{role}`. 200 with the user. 403 `CANNOT_CHANGE_OWN_ROLE`, 404 `USER_NOT_FOUND`, 400 `INVALID_ID` |

Other roles get 403 `FORBIDDEN_ROLE`. A new role applies on the user's next request; their tokens stay valid.

### Events

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/events` | Published events, one page (see below). `mine=true` lists the caller's own events in every status instead; 401 without sign-in |
| GET | `/events/cities` | Cities of published events, past ones included, in alphabetical order (Č sorts with C) |
| GET | `/events/tags` | Tags of published events, most used first. `limit` 1 to 100, default 50 |
| POST | `/events` | Organizer or admin. 201 with a `draft` owned by the caller. 422 `STARTS_IN_PAST` or `UNKNOWN_IMAGE`, 403 `IMAGE_NOT_OWNED` |
| GET | `/events/{id}` | 200 with the event, `is_favorite` and `my_reservation` (`{id, seats}` of the caller's confirmed reservation, otherwise `null`) and `my_review` (the caller's review, otherwise `null`). 404 `EVENT_NOT_FOUND`, 400 `INVALID_ID` |
| GET | `/events/by-slug/{slug}` | Same as above, by slug |
| PUT | `/events/{id}` | Replaces the editable fields. 403 `NOT_EVENT_OWNER`, `EVENT_PAST` or `IMAGE_NOT_OWNED`, 409 `CAPACITY_BELOW_SEATS_TAKEN` or `EVENT_CANCELLED`, 422 `UNKNOWN_IMAGE` |
| POST | `/events/{id}/publish` | Draft to published. 400 `INVALID_TRANSITION` |
| POST | `/events/{id}/cancel` | Cancels the event and its confirmed reservations. 400 `INVALID_TRANSITION` |
| DELETE | `/events/{id}` | Admin only. 204. 409 `EVENT_HAS_RESERVATIONS` |

Body for create and edit: `title` (3 to 120), `description` (HTML from the rich text editor, up to 20000 characters; see below), `category` (`music`, `theatre`, `talk`, `workshop`, `sport`, `festival`, `other`), `city`, `venue`, optional `address`, `starts_at` and `ends_at` with a UTC offset (end after start), `capacity` (1 to 100000), `price` in RSD (0 or more, 0 means free), `cancellation_hours` (`0`, `24` or `48`: reservations can be cancelled until that many hours before the start; `0`, the default, means until the start), `tags` (up to 10, each 2 to 30 characters; stored lowercased with spaces collapsed, duplicates dropped), `participants` (up to 20 of `{name, role}`; name 2 to 80, role optional, up to 40), optional `image` (a URL returned by `POST /images`; `null` shows the category motif). The organizer, status, seats and ratings are set by the backend; such fields in the body are ignored.

Visibility: published and cancelled events are public, so a link to a cancelled event shows that it was cancelled. Drafts are visible only to their organizer and admins; for anyone else they are 404. Change rules:

- The organizer of the event and admins may edit, publish and cancel.
- After the event ends, only an admin may still change it.
- The slug comes from the title once, with Serbian Latin and Cyrillic transliterated (`Ђорђе` and `Đorđe` both give `djordje`). A taken slug gets `-2`, `-3`. Editing the title keeps the slug.

The description is cleaned on the server. It keeps `p`, `br`, `h2`, `h3`, `h4`, `strong`, `em`, `u`, `s`, `a` (http, https and mailto links only, with `rel="noopener noreferrer nofollow"`), `ul`, `ol`, `li` and `blockquote`. Scripts are removed with their content; other tags, `h1` included, are removed but their text stays. A description with no text left is 422.

Each participant in the response has a `key` made from the name the same way as slugs (`Đorđe Balašević` gives `djordje-balasevic`); the person filter will use it.

Query parameters of `GET /events`, all optional and combined with AND:

| Parameter | Meaning |
| --- | --- |
| `when` | `upcoming` (default): not yet ended, so running events stay listed. `past`: ended, for the archive |
| `sort` | `soonest` (default for upcoming), `latest` (default for past), `newest` (created), `price_asc`, `price_desc`, `rating_desc`. Each ends with `_id` |
| `search` | Up to 100 characters, matched literally and ignoring case in title, venue, city, the description text (not its markup), tags and participant names |
| `category`, `tag`, `city` | Exact values; `tag` is lowercased first. `city` takes a value from `/events/cities` |
| `organizer` | Organizer id. 400 `INVALID_ID` when malformed |
| `person` | A participant `key`, such as `djordje-balasevic` |
| `date_from`, `date_to` | Times with a UTC offset. An event is kept when it overlaps the range |
| `min_price`, `max_price`, `free` | Price range in RSD; `free=true` keeps only price 0 |
| `has_seats` | `true` keeps events with seats left |
| `page`, `page_size` | From 1; 1 to 100, default 20 |

Cancelled events are never listed, but stay readable by id and slug.

The response adds `seats_left`, `is_past` (true once `ends_at` has passed) and `organizer_name`.

### Images

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/images` | Organizer or admin. One image as the multipart field `file`. 201 with `{"url": "..."}`. 413 `FILE_TOO_LARGE`, 415 `UNSUPPORTED_IMAGE_TYPE`, 400 `EMPTY_FILE`, `INVALID_IMAGE` or `IMAGE_TOO_LARGE` |

- The type comes from the file's first bytes, not its name or declared type. JPEG, PNG and WebP up to 5 MB are accepted.
- The image is decoded, turned upright from its EXIF orientation, shrunk to at most 1600 px on the longest side and saved as WebP. Re-encoding drops all metadata, GPS location included. More than 40 megapixels is refused before decoding.
- An event may use an image only if its organizer uploaded it; an admin may set any upload.
- A replaced or removed image is deleted, and so is the image of a deleted event, unless another event still uses it. Uploads that no event has used for 24 hours are deleted by a background task every 6 hours.
- Files go to local storage (`backend/media`, served at `/media`) or to Cloudinary, as `IMAGE_STORAGE` says. Each upload records its storage, so a switch later still deletes older files from where they live.
- An event without an image shows its category motif in the browser.

### Reservations

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/events/{id}/reservations` | Signed in. Body `{"seats": 1 to 6}`. 201 with the reservation. 409 `EVENT_FULL`, `ALREADY_RESERVED`, `EVENT_CANCELLED`, `EVENT_STARTED` or `EVENT_NOT_PUBLISHED`; 403 `OWN_EVENT` for the event's organizer |
| POST | `/reservations/{id}/cancel` | The owner, before the event's cancellation deadline. 200 with the reservation, seats released. 409 `ALREADY_CANCELLED`, `CANCELLATION_CLOSED` or `EVENT_STARTED`; 404 `RESERVATION_NOT_FOUND` for anyone else |
| GET | `/me/reservations` | Signed in. The caller's reservations, cancelled ones included, each with a short `event`. `when=upcoming` (default, soonest first) or `past` (latest first), `page`, `page_size` |
| GET | `/events/{id}/reservations` | Organizer of the event or admin. Newest first, each with `user` (`id`, `display_name`, `email`). Optional `status=confirmed\|cancelled`, `page`, `page_size`. 403 `NOT_EVENT_OWNER` |

A reservation: `id`, `event_id`, `seats`, `status` (`confirmed` or `cancelled`), `created_at`, `cancelled_at`, `cancelled_by` (`user`, `organizer` or `system`).

- The seat check is one conditional update on the event inside a transaction: it raises `seats_taken` only while the new seats fit, then the reservation is inserted. Twelve requests for the last five seats give five reservations and seven `EVENT_FULL`; a test checks this.
- One confirmed reservation per user and event, guarded by a unique partial index. After cancelling, the user may reserve again.
- Cancelling an event cancels its confirmed reservations with `cancelled_by: organizer`; their seats stay taken, since the event is not happening.

### Favorites

| Method | Path | Notes |
| --- | --- | --- |
| PUT | `/me/favorites/{event_id}` | Signed in. Saves a published event, past or future. 204, also when it is already saved. 409 `EVENT_CANCELLED` or `EVENT_NOT_PUBLISHED`, 404 `EVENT_NOT_FOUND`, 400 `INVALID_ID` |
| DELETE | `/me/favorites/{event_id}` | Signed in. 204, also when it was not saved. Works for cancelled events too |
| GET | `/me/favorites` | Signed in. One page of saved events, cancelled ones included. `when=upcoming` (default, soonest first) or `past` (latest first), `page`, `page_size` |

`GET /events`, `GET /me/favorites` and the two single event reads carry `is_favorite` for the caller; it is `false` without sign-in. Responses to create, edit, publish and cancel do not carry it.

### Reviews

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/events/{id}/reviews` | Public. One page, newest first: `page`, `page_size`. 404 `EVENT_NOT_FOUND` |
| POST | `/events/{id}/reviews` | Signed in. 201. 403 `EVENT_NOT_ENDED`, `NOT_ATTENDED` (no confirmed reservation) or `OWN_EVENT`, 409 `ALREADY_REVIEWED`, 404 `EVENT_NOT_FOUND` |
| PUT | `/reviews/{id}` | The author. 403 `NOT_REVIEW_AUTHOR`, 404 `REVIEW_NOT_FOUND` |
| DELETE | `/reviews/{id}` | The author or an admin. 204. 403 `NOT_REVIEW_AUTHOR`, 404 `REVIEW_NOT_FOUND` |

Body for create and edit: `rating` (whole number, 1 to 5) and optional `text` (plain text, up to 2000 characters). A review has `id`, `event_id`, `author` (`id`, `display_name`), `rating`, `text`, `created_at` and `updated_at`. Every change recalculates `rating_avg` (two decimals in responses) and `rating_count` on the event in the same transaction.

### Comments

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/events/{id}/comments` | Public. One page of threads, newest first, each with all its `replies`, oldest first: `page`, `page_size`. `total` counts threads. 404 `EVENT_NOT_FOUND` |
| POST | `/events/{id}/comments` | Signed in. `body` and optional `parent_id`. 201. 409 `EVENT_CANCELLED` or `EVENT_NOT_PUBLISHED`, 422 `REPLY_TO_REPLY`, 404 `EVENT_NOT_FOUND` or `COMMENT_NOT_FOUND` |
| PUT | `/comments/{id}` | The author. `body`. Sets `edited_at`. 403 `NOT_COMMENT_AUTHOR` |
| DELETE | `/comments/{id}` | The author or an admin. 204. 403 `NOT_COMMENT_AUTHOR` |
| POST | `/comments/{id}/hide`, `/comments/{id}/unhide` | The organizer of the event or an admin. 200, also when nothing changes. 403 `NOT_COMMENT_MODERATOR` |

`body` is plain text, 1 to 1000 characters. A comment has `id`, `event_id`, `parent_id`, `author` (`id`, `display_name`), `body`, `is_deleted`, `is_hidden`, `edited_at` and `created_at`. A deleted comment with replies stays as a placeholder with `is_deleted: true` and no `author` or `body`. Only moderators receive hidden comments; for everyone else they answer 404 `COMMENT_NOT_FOUND`.

### Health

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/health` | 200 when MongoDB answers, 503 when it does not |

## Documentation

- [PROJECT_BRIEF.md](PROJECT_BRIEF.md): domain, data model, rules, API, permissions and phases
- [CLAUDE.md](CLAUDE.md): conventions and the definition of done
- [docs/decisions.md](docs/decisions.md): decisions and the reasons behind them

## Getting started

### Prerequisites

- [uv](https://docs.astral.sh/uv/) (installs Python 3.14 for the project)
- MongoDB 9.0 running as a single-node replica set. Transactions need a replica set, even with one node:
  1. In `mongod.cfg` add:
     ```yaml
     replication:
       replSetName: rs0
     ```
  2. Restart the MongoDB service, then run once in `mongosh`:
     ```js
     rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "localhost:27017" }] })
     ```

### Backend

```bash
cd backend
uv sync                      # creates .venv with Python 3.14 and all dependencies
cp .env.example .env         # then set JWT_SECRET (the command is in the file)
uv run uvicorn app.main:create_app --factory --reload
```

- API: <http://localhost:8000>
- Swagger UI: <http://localhost:8000/docs>
- Health check: <http://localhost:8000/health>

The app refuses to start without a `JWT_SECRET` of at least 32 bytes, and with `IMAGE_STORAGE=cloudinary` but a missing Cloudinary key.

Registration always creates an attendee. To get other roles (from `backend/`):

```bash
uv run python -m scripts.seed_users --password <password>          # admin@, organizer@, attendee@example.com
uv run python -m scripts.set_role --email you@example.com --role admin  # an account that already exists
uv run python -m scripts.seed_events                                # 14 sample events by organizer@example.com, reservations for the past ones
```

The sample events have dates relative to today: twelve upcoming (one a draft, one with only four seats), two in the past for the archive. Running it again skips the titles that exist.

### Frontend

Needs Node 26 (see `.nvmrc`; with nvm: `nvm install 26` and `nvm use 26`).

```bash
cd frontend
npm install
cp .env.example .env
npm run dev
```

App: <http://localhost:5173>. The backend must be running. Pages so far:

| Path | Who |
| --- | --- |
| `/` | everyone: upcoming events, filters in the URL, a grid of 3, 4 or 6 columns |
| `/archive` | everyone: past events, latest first, the same filters |
| `/events/:slug` | everyone: the event page; drafts only for their organizer and admins. Signed-in users reserve 1 to 6 seats there and cancel until the deadline |
| `/me/reservations` | signed in: upcoming and past reservations, cancel |
| `/me/favorites` | signed in: saved events, upcoming and past |
| `/login`, `/register` | guests; `?redirect=/path` returns there after signing in |
| `/organizer/events` | organizers and admins: their own events in every status, upcoming or past; publish and cancel |
| `/organizer/events/:id/reservations` | the event's organizer and admins: who reserved, how many seats, filter by status |
| `/organizer/events/new`, `/organizer/events/:id/edit` | organizers and admins: the event form with the rich text editor, tags, participants and image upload |
| `/admin/users` | admins: search, role filter, pages and role changes |

### Tests and lint

```bash
cd backend
uv run pytest -q
uv run ruff check .
uv run ruff format --check .

cd ../frontend
npm run test
npm run lint
npm run build
```

Backend tests use the `seatwise_test` database on `mongodb://localhost:27017/?replicaSet=rs0` and drop it when they finish. Set `MONGODB_URL` to use another server. They never read `.env`.

## License

MIT. See [LICENSE](LICENSE).
