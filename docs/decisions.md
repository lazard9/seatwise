# Decisions

Each entry records a choice the brief left open or changed: the date, the decision, why, and what was rejected.

## 2026-11-21: Project name is Seatwise

- **Decision:** The project and repository are named `seatwise`.
- **Reason:** The name points at the hardest problem in the domain: seats, capacity and concurrent reservations.
- **Rejected:** `events-app` (generic), `ld-events-app`.

## 2026-11-21: TanStack Router instead of React Router

- **Decision:** The frontend uses TanStack Router with file-based routes.
- **Reason:** The event list keeps search, filters, sort and page in the URL. TanStack Router validates search params with a schema and types them end to end, so invalid URLs are handled in one place. Route guards fit in `beforeLoad`, and loaders work together with TanStack Query.
- **Rejected:** React Router (search params are untyped strings). Next.js and other SSR frameworks (a second server next to FastAPI and a more complex cookie-based auth flow, for little gain in this project).

## 2026-11-21: MongoDB 9.0, installed locally without Docker

- **Decision:** Development uses MongoDB 9.0 installed as a Windows service and configured as the single-node replica set `rs0`. CI uses the `mongo:9.0` image started as a replica set. Docker Compose is used only for the production stack.
- **Reason:** The development machine has no Docker. A local replica set supports transactions exactly like the containerised one, so the transactional code is still tested as it runs.
- **Rejected:** Docker Desktop for development (needs WSL2 and disk space, adds nothing for a single database). MongoDB Atlas free tier (remote, slow for tests). MongoDB 7 from the original brief (9.0 is the current release and is what is installed).

## 2026-11-21: uv manages Python

- **Decision:** The backend uses `uv` for the Python version, the virtual environment and dependencies (`pyproject.toml` and `uv.lock`).
- **Reason:** One tool, reproducible lock file, fast installs locally and in CI.
- **Rejected:** `pip` with `requirements.txt` files.

## 2026-11-21: PyMongo async API instead of Motor

- **Decision:** The backend talks to MongoDB through `pymongo.AsyncMongoClient`.
- **Reason:** Motor is deprecated. MongoDB replaced it with the async API built into PyMongo, which supports sessions and transactions the same way.
- **Rejected:** Motor, as listed in the original brief.

## 2026-11-21: App factory, started with `--factory`

- **Decision:** `app.main.create_app(settings)` builds the app. There is no module-level `app`. Uvicorn runs it with `uvicorn app.main:create_app --factory`.
- **Reason:** Importing the module reads no settings and opens no connection, so tests build the app with their own settings and the test database.
- **Rejected:** A module-level `app = create_app()`, which would require a valid environment just to import the module.

## 2026-11-21: Frontend toolchain from the current Vite template

- **Decision:** Node 26 (`.nvmrc`), Vite 8, TypeScript 7 with `strict` and `noUncheckedIndexedAccess`, oxlint for linting, Tailwind CSS 4 through its Vite plugin, Vitest 5 with jsdom.
- **Reason:** These are what the official `create-vite` React TypeScript template ships today. oxlint replaces ESLint in that template and runs much faster.
- **Rejected:** ESLint (adds a slower second linter with no rule we need yet).

## 2026-11-21: Generated route tree is committed

- **Decision:** `frontend/src/routeTree.gen.ts` is committed and ignored by the linter.
- **Reason:** `npm run build` runs `tsc -b` before Vite, so the file must exist on a fresh checkout and in CI. The router plugin regenerates it whenever routes change.
- **Rejected:** Ignoring it in git and generating it in a separate step.

## 2026-11-21: Vitest runs through a small launcher

- **Decision:** `npm run test` calls `scripts/vitest.mjs`, which starts Vitest with the drive letter of the working directory in upper case.
- **Reason:** On Windows, a shell that starts in `d:\` makes Vitest load its own module twice, and every test file fails with "failed to find the current suite". Changing `root` or `setupFiles` in the config does not fix it. On Linux the launcher changes nothing.
- **Rejected:** Vitest globals (every future `import from 'vitest'` would still break), asking contributors to open the folder as `D:\`.

## 2026-11-21: Reserved seating is phase 7

- **Decision:** Choosing specific seats is added as phase 7, after comments. Delivery and polish move to phases 8 and 9. Until then events use general admission as in the brief.
- **Reason:** It fits the product and adds a second concurrency problem (seat holds that expire), but it depends on events and reservations working first. Keeping `seats` as a count and adding `seat_labels` later means phases 1 to 6 need no rework.
- **Rejected:** Building it into phase 3 (doubles the hardest phase), leaving it out.

## 2026-11-21: Account field rules

- **Decision:** Password 8 to 128 characters, no composition rules. Display name 2 to 50 characters after trimming. Email validated and stored lowercased; the unique index on `email` decides duplicates (409 `EMAIL_TAKEN`).
- **Reason:** The brief is silent. Length matters more than character classes (NIST SP 800-63B). The upper limit keeps Argon2 input bounded. Letting the index decide means two simultaneous sign-ups cannot both succeed.
- **Rejected:** Required digits or symbols, a find-then-insert duplicate check.

## 2026-11-21: Startup fails when MongoDB is unreachable

- **Decision:** The lifespan creates all indexes before the app accepts requests. If MongoDB cannot be reached, startup fails.
- **Reason:** The brief requires indexes at startup, and running without the unique indexes would let duplicates in. A failed start is visible at once; a process manager or Docker restarts it. `/health` still reports 503 if the database goes away later.
- **Rejected:** Starting without indexes and creating them later.

## 2026-11-21: Removed "pin limit" from the 409 list

- **Decision:** The status code table no longer lists a pin limit.
- **Reason:** Nothing in the events domain is pinned; the entry was left over from an earlier project.
- **Rejected:** Keeping it.

## 2026-11-21: Refresh rotation runs in a transaction

- **Decision:** One refresh reads the presented token, marks it used and inserts the next token in a single transaction. Every successful refresh writes the presented row, also inside the grace period. Revoking a family is a transaction too. Expected failures are returned from the transaction, not raised, and the family is revoked after it.
- **Reason:** Two refreshes of the same token, or a refresh racing a revocation, then write the same document. MongoDB lets only one commit and the driver reruns the other, which sees the new state. Without this, a token issued during a revocation could survive it. Raising inside the transaction would also roll back the revocation.
- **Rejected:** A find followed by separate writes (lost races), a lock collection (more moving parts for the same result).

## 2026-11-21: Refresh sessions slide, the grace period is 10 seconds

- **Decision:** Each refresh gives the new token a full 7 days, so an active user stays signed in. A rotated token is accepted again for 10 seconds; each such reuse gets its own next token in the same family. After that, reuse revokes the family.
- **Reason:** Tabs share one cookie, and two of them can send the same token before either sees the new one. The cost is that a copied token used within those 10 seconds is not detected; the brief asks for the grace period.
- **Rejected:** A fixed lifetime from sign-in (signs out active users every week), no grace period (the two-tab test fails: 4 of 5 tabs got 401).

## 2026-11-21: Refresh cookie details

- **Decision:** Cookie `seatwise_refresh`, path `/auth`, `HttpOnly`, `SameSite=Lax`, `Secure` from `REFRESH_COOKIE_SECURE`. A failed refresh clears it. Logout needs no access token and always returns 204.
- **Reason:** Path `/auth` keeps the cookie off every other API call. `SameSite=Lax` stops other sites from sending it with a POST, which covers CSRF for the two cookie routes. Logout must work after the access token has expired, and a page that signs out should never see an error.
- **Rejected:** Path `/auth/refresh` only (logout also needs the cookie), a CSRF token (not needed with `SameSite=Lax` and no state change on GET).

## 2026-11-23: One page shape for every list

- **Decision:** Paginated endpoints take `page` (from 1) and `page_size` (1 to 100, default 20) and return `{items, total, page, page_size}`. `GET /users` is the first; events, reviews and comments will use the same model.
- **Reason:** One shape means one frontend pager and one set of tests. Page numbers fit the brief, which puts `page` in the URL. The sort ends with `_id`, so equal timestamps never repeat or skip a row across pages.
- **Rejected:** Cursor pagination (no page numbers to show or share in a URL), a different shape per resource.

## 2026-11-23: Role changes and the last admin

- **Decision:** `PATCH /users/{id}/role` refuses the caller's own id (403 `CANNOT_CHANGE_OWN_ROLE`). An admin may change another admin. Setting the role a user already has returns 200. A role change does not end the user's sessions.
- **Reason:** The brief says "not self". It also means at least one admin always remains: the acting admin can never remove their own access. Sessions can stay because the role is read from the database on every request.
- **Rejected:** Counting admins before every change (the self rule already covers it), revoking sessions on a role change (not needed).

## 2026-11-23: Admin user search is a literal, case-insensitive match

- **Decision:** `search` on `GET /users` matches anywhere in the email or display name, ignoring case. The text is escaped before it goes into the regex, and limited to 100 characters.
- **Reason:** The admin page needs to find a person by part of a name. Escaping keeps `a.b` from matching `axb` and stops a caller from sending a costly pattern. The user count is small enough that a scan is fine.
- **Rejected:** A text index (word-based, so no partial matches), no search.

## 2026-11-23: Scripts for demo users and the first admin

- **Decision:** `scripts/seed_users.py` creates `admin@`, `organizer@` and `attendee@example.com` with a password given on the command line; running it again keeps passwords and restores the roles. `scripts/set_role.py` sets the role of an existing account by email.
- **Reason:** Registration always creates an attendee, so without a script nobody could become admin. The password is an argument so no known default password exists. `example.com` is reserved for examples and passes email validation.
- **Rejected:** An admin email in the environment that is promoted at startup (startup should not change data), a default demo password.

## 2026-11-23: Session check before any route renders

- **Decision:** The root route's `beforeLoad` awaits one refresh call per page load. Guards then read the Zustand store directly. The access token lives only in memory.
- **Reason:** The brief asks that guarded routes render only after the check. Doing it in the root route means every guard sees `signedIn` or `guest`, never `unknown`, and a reload on `/admin/users` stays there. Memory keeps the token away from scripts that read storage.
- **Rejected:** Rendering first and redirecting when the check finishes (a guest briefly sees a guarded page, an admin briefly sees the sign-in page), `localStorage` for the access token.

## 2026-11-23: Axios uses its fetch adapter; tests mock the API with MSW

- **Decision:** The API client is Axios with `adapter: 'fetch'`. Frontend tests run against MSW handlers, and a request with no handler fails the test.
- **Reason:** jsdom's `XMLHttpRequest` enforces CORS in its own way, so every mocked request failed as a network error. With fetch, tests and browsers take the same path. MSW tests the real client, interceptors included, instead of mocking our own modules.
- **Rejected:** Mocking `api/` modules with `vi.mock` (would not test the refresh logic), adding CORS headers to every mock.

## 2026-11-23: Sign-in redirects and the no-access page

- **Decision:** A guest on a guarded page goes to `/login?redirect=<path>` and returns there after signing in. The target must start with one `/`; anything else goes to `/`. A signed-in user without the role sees a "No access" page inside the normal layout. Signing up signs the user in at once.
- **Reason:** A `redirect` that accepts `//other.site` sends users to another site after they type their password (open redirect). Showing "No access" tells the user why, where a silent redirect home would look like a bug. Asking for the password twice after sign-up adds a step for nothing.
- **Rejected:** Redirecting a wrong role to `/`, a separate sign-in step after sign-up.

## 2026-11-23: Event states and who may change them

- **Decision:** A new event is always a draft. `publish` goes from draft to published only. `cancel` works from draft or published. Any other transition is 400 `INVALID_TRANSITION`. A cancelled event cannot be edited (409 `EVENT_CANCELLED`). An event counts as past once `ends_at` has passed; after that only an admin may edit, publish or cancel it (403 `EVENT_PAST`).
- **Reason:** Publishing as a separate step lets an organizer check the event before anyone sees it. Allowing cancel on a draft gives organizers a way to drop a draft, since delete is admin only. Using the end, not the start, as "past" keeps a running festival editable and listed.
- **Rejected:** A `status` field in the create body (two ways to publish), cancel from published only (a draft could never be removed by its organizer).

## 2026-11-23: Cancelled events stay public, drafts answer 404

- **Decision:** Published and cancelled events can be read by anyone. A draft is 404 `EVENT_NOT_FOUND` for anyone but its organizer and admins, the same as a missing event. Another organizer editing an event they can see gets 403 `NOT_EVENT_OWNER`. The brief was changed to match.
- **Reason:** The project owner decided that people must see that an event was cancelled: someone with a reservation or a shared link gets the event with `status: cancelled`, not a 404. A 403 for a draft would tell a stranger that a draft with that id or slug exists.
- **Rejected:** Hiding cancelled events like drafts (the first version, from the brief as it was).

## 2026-11-23: Slugs are picked before insert and retried on a clash

- **Decision:** The slug is read from the title with Serbian transliteration, cut to 80 characters at a word boundary, and falls back to `event`. The service reads the taken `base` and `base-N` slugs, picks the first free one, and inserts. If the unique index rejects it because another create won, it picks again (up to 10 times).
- **Reason:** The unique index is the only check that holds under concurrency. A test creates five events with one title at once and gets five slugs; with one attempt it fails.
- **Rejected:** A random suffix (ugly links), a counter collection (one more collection for a rare race).

## 2026-11-23: Edits check their conditions in the write itself

- **Decision:** `PUT /events/{id}` replaces all editable fields. The update filter requires `seats_taken <= capacity` and a status other than cancelled, so a reservation or a cancel that lands after the first read cannot be overwritten. When the filter misses, the service reads again to return the right code.
- **Reason:** Checking capacity in Python and then writing leaves a gap where a reservation can push `seats_taken` above the new capacity.
- **Rejected:** A transaction for a single-document update (the conditional write is enough).

## 2026-11-23: Cancel and delete run in transactions with reservations

- **Decision:** Cancel sets the event to cancelled and its confirmed reservations to cancelled with `cancelled_by: organizer` in one transaction. Seats are not released. Delete is admin only and refuses an event with any reservation, confirmed or cancelled (409 `EVENT_HAS_RESERVATIONS`); the check and the delete share one transaction.
- **Reason:** The brief requires cancel to be atomic. Cancelled reservations are history that points at the event, so deleting it would leave them dangling. A reservation commit also writes the event, so it conflicts with a delete in progress and one of the two is retried.
- **Rejected:** Allowing delete when only cancelled reservations remain (breaks "my reservations" history).

## 2026-11-23: Event input details

- **Decision:** Times must carry a UTC offset; a time without one is 422. They are stored in UTC. `price` is rounded to two decimals, capped at 1000000; `capacity` is capped at 100000. A blank `address` is stored as missing. `starts_at` in the past on create is 422 `STARTS_IN_PAST`; on edit it is not checked.
- **Reason:** A time without an offset could mean any zone. The caps stop typing mistakes. The brief asks for a future start only on create, and an admin must be able to fix a past event.
- **Rejected:** Assuming Europe/Belgrade for times without an offset.

## 2026-11-23: The public list shows published events only; the site comes before uploads

- **Decision:** `GET /events` lists only published events. Cancelled events stay readable by id and slug but are left out of the list. Phase 2 order changes: after the list API comes the home page and the event page, then image uploads, then the organizer pages.
- **Reason:** The list is for events people can still go to. The project owner wants to see events in the browser as early as possible; the home page and event page do not need uploads, since `image` is `null` until then.
- **Rejected:** Cancelled events in the list with a label (clutters the list), uploads before any page.

## 2026-11-23: Tags, participants, rich text description and an archive

- **Decision:** The project owner extended the brief:
  - Events get free `tags` (up to 10, lowercased; the form suggests existing ones) and `participants` (up to 20 people with a name and an optional role such as director or performer). Each participant has a `key` made from the name, so a click on a name lists all their events.
  - The description is rich text with h2 to h4 and no h1. It is stored as HTML that the backend sanitizes against a fixed list of tags and attributes.
  - `GET /events` gets `tag`, `person`, `organizer` and `when` (`upcoming` or `past`). The archive at `/archive` lists past events, latest first.
  - The home page grid has 3, 4 or 6 columns, chosen by the visitor and kept in the URL. Phones show one or two.
  - Design: minimal and typographic, no boxes or shadows around cards.
  - Prices are in RSD: `Free` for 0, otherwise the amount without decimals.
- **Reason:** The owner wants to browse by tag and by person, and keep past events findable. HTML is what a rich text editor produces and the event page can render it directly, but only after the server removes scripts, event handlers and unknown tags, since another user wrote it.
- **Rejected:** A fixed tag list kept by admins (more work for admins), Markdown for the description (the owner asked for a rich text editor), `include_past=true` from the first brief (the archive needs past events only, in a different order).

## 2026-11-23: How the description is cleaned and stored

- **Decision:** The server cleans the description with `nh3` (a Rust HTML sanitizer) against a fixed list of tags. Links keep only http, https and mailto URLs and get `rel="noopener noreferrer nofollow"`. Scripts go with their content; other unknown tags, `h1` included, go but keep their text. The limit is 20000 characters of HTML, and a description with no text after cleaning is 422. A plain text copy, `description_text`, is stored for search and never returned.
- **Reason:** Another user writes this HTML and the event page renders it, so cleaning on the server is what stops stored XSS; the frontend editor is not a security boundary. An allow list is safe by default: a tag nobody thought about is removed. Searching the plain text avoids matching words inside tags.
- **Rejected:** Bleach (deprecated), a deny list of dangerous tags (misses new ones), cleaning only in the browser.

## 2026-11-23: Tags and participants

- **Decision:** Tags are trimmed, spaces collapsed, lowercased and deduplicated; 2 to 30 characters, up to 10. Participants are `{name, role}` with an optional role; the backend adds `key` from the name with the slug function. The same person may appear twice with different roles. Both lists are replaced whole on edit.
- **Reason:** Lowercased tags make "Jazz" and "jazz" one filter value. A key from the name lets the person filter match `Ђорђе` and `Đorđe` as one person and gives a clean URL.
- **Rejected:** A separate people collection with ids (a profile page is not asked for; names are enough for a filter).

## 2026-11-25: The public event list

- **Decision:** `GET /events` takes its query parameters as one Pydantic model. Filters combine with AND. `when=upcoming` (default) keeps events that have not ended and sorts soonest first; `when=past` keeps ended events and sorts latest first. A date range keeps events that overlap it. Search is literal and case-insensitive over title, venue, city, the plain description text, tags and participant names. `mine=true` replaces the published-only rule with "organizer is the caller" and keeps every status; `when` still applies. Contradicting values, such as a minimum price above the maximum, give an empty page instead of an error.
- **Reason:** Overlap keeps a festival that started yesterday in today's list. Searching the stored plain text means `strong` never matches `<strong>`. One model keeps the parameters, their limits and their defaults in one place for the route and the tests.
- **Rejected:** A text index (word-based, no partial matches, one per collection), `include_past=true` from the first brief (mixes the archive into the main list).

## 2026-11-25: Organizer name is copied into the event, cities sort the Serbian way

- **Decision:** An event stores `organizer_name` from the organizer's display name when it is created and returns it. `/events/cities` sorts by the transliterated name, so `Čačak` comes after `Beograd`. `/events/tags` counts tags over published events.
- **Reason:** Cards and the organizer filter need the name, and a copy needs no lookup per list. Display names cannot be changed yet; when that arrives, the change must update the copies in the same transaction. Plain Unicode order would put Č, Š and Ž after Z.
- **Rejected:** A `$lookup` on users for every list (slower, more code for a value that does not change).

## 2026-11-25: Design system: Tailwind tokens, self-hosted fonts, one accent

- **Decision:** Styling stays Tailwind. Colors, fonts and the type scale (12, 14, 16, 20, 28 and the page title) are tokens in `src/index.css` under `@theme`, defined for light and dark. Fonts are Onest (text and headings, weight 600 for large headings) and IBM Plex Mono (labels, dates), bundled through `@fontsource`. One accent color, blue. Cards have no box or shadow. An eyebrow is always a `p` or `span`. The only hand-written element CSS is `.event-description`. A script in `index.html` applies a saved theme before the first paint; the header toggle cycles Auto, Dark and Light.
- **Reason:** The project owner chose a minimal, typographic look and asked that everything stay easy to change; tokens make a color or font change one edit. BEM solves global CSS collisions, which components with utility classes do not have. Bundled fonts send no request to Google and both faces cover Serbian Latin and Cyrillic. The description is server HTML, so its tags cannot take classes.
- **Rejected:** BEM next to Tailwind (two systems), Google Fonts links (a third-party request on every visit), Cormorant for headings (option B in the proposal).

## 2026-11-25: Event list in the browser

- **Decision:** `/` and `/archive` are one page with two defaults. Every filter, the sort, the page and the column count live in the URL and are checked by one Zod schema; a bad value is dropped. A page holds 24 events, which fills complete rows of 3, 4 and 6. Columns are a view setting and never reach the API; below 1024px the grid uses one to three columns and the switch is hidden. Filters are words with an underline, not boxes. Day filters (`from`, `to`) are calendar days in the visitor's time zone, sent as the start and end of those days. Event times are always shown in Belgrade time. Prices show `Free` for 0, otherwise `1.500 RSD`. The event page cleans the description again with DOMPurify before rendering it.
- **Reason:** A shareable URL is the brief's rule for lists. 24 avoids a half-empty last row in every column choice. Events take place in Serbia, so a visitor abroad must see the local start time. The server is the real guard against unsafe HTML; DOMPurify in the browser is a second line in case a bad value ever reaches the database another way.
- **Rejected:** A separate page size per column choice (the page changes when the columns change), price range inputs (the API supports them; the UI waits until someone needs them).

## 2026-11-29: Image uploads

- **Decision:** `POST /images` stores one processed WebP and records `url`, `storage`, `storage_id`, `uploader_id`, `created_at` and `touched_at` in `uploads`. An event sends the returned URL as `image`; the service checks the upload exists and belongs to the event's organizer (any upload for an admin) and copies its storage id to the internal `image_public_id`. Attaching refreshes `touched_at`. Every delete of an upload, after a replace, an event delete or by the cleanup, first checks that no event uses the URL and then deletes with a filter on the `touched_at` it read. The cleanup runs inside the API process. The Cloudinary SDK is blocking, so its calls run in a worker thread, with the credentials passed per call. An event without an image gets no placeholder URL: the browser shows the category motif.
- **Reason:** The `touched_at` filter closes the race between the cleanup and an organizer attaching an old upload: whichever writes second sees the change and backs off, with no lock and no transaction across a file store that cannot roll back. Files are deleted only after their record is gone, so a failed file delete costs space, never a broken image. The motifs are already part of the design and need no stored files.
- **Rejected:** Deleting files inside the event transaction (a storage delete cannot be rolled back), a separate cleanup service (one more process to run for a small job), bundled placeholder images (the motifs do the job), the Cloudinary REST API by hand (more code for signing requests).

## 2026-11-30: Organizer pages and the event form

- **Decision:** `/organizer/events` lists the caller's own events through `mine=true`, for admins too, with Upcoming and Past in the URL. A new event is saved as a draft and the organizer returns to My events, where Publish is; after an edit the event page opens. Cancelling asks first, inline, with focus on "Keep it". Organizers lose edit, publish and cancel once an event has ended, as on the server. The description editor is TipTap with headings 2 to 4, bold, italic, underline, strike, links (http, https and mailto only), lists and quotes; empty paragraphs at the end are dropped before sending. The form reads start and end times as Belgrade time and sends UTC. Tags are suggested with a native `datalist` from `/events/tags`. An image uploads as soon as it is chosen and the form keeps only the returned URL; files over 5 MB are refused before sending. TipTap is pinned to a release more than two weeks old.
- **Reason:** Event times are shown in Belgrade time everywhere, so the form must use the same clock or an organizer abroad would shift the event by hours. Uploading at once gives a preview and lets the server reject a bad file before the rest of the form is filled. A `datalist` is keyboard and screen reader friendly with no custom combobox code. A fresh package release is the usual window for a hijacked version.
- **Rejected:** A separate "all events" view for admins here (they have the public lists and the event pages), a modal for cancel confirmation (more focus handling for one question), uploading on submit (no preview, and a failed upload would lose the whole submit), a custom tag combobox.

## 2026-11-30: Reservations

- **Decision:** Reserving runs one transaction: look for the caller's confirmed reservation, raise `seats_taken` with a conditional update that matches only a published, not started event where the seats still fit, then insert the reservation. A unique partial index on `event_id, user_id` for `confirmed` is the last guard, and its duplicate error maps to `ALREADY_RESERVED`. When the conditional update matches nothing, the event is read again to say why (`EVENT_FULL`, `EVENT_CANCELLED` or `EVENT_STARTED`). Cancelling lowers `seats_taken` in the same transaction as the status change. Someone else's reservation answers 404, not 403. Only the event detail (`/events/{id}`, `/events/by-slug/{slug}`) carries `my_reservation`; lists do not. `/me/reservations` joins the event with `$lookup` and splits on the event's end like the public list. The organizer's list joins the user for name and email. The demo data comes from `scripts.seed_events`, which uses the same services as the API.
- **Reason:** Two reservations for one event both write the event document, so MongoDB serializes them: one commits, the other is retried and sees the new count. That keeps the count right without locks; the load test with twelve requests for five seats proves it, and fails when the seat condition is removed. A 404 for another user's reservation does not reveal that the id exists. Cards do not need `my_reservation`, and adding it to lists would cost a lookup per page.
- **Rejected:** Counting reservations on each request instead of keeping `seats_taken` (slower, and still needs a guard against two inserts), checking seats in Python before the update (two requests can both pass the check), `my_reservation` on every list item.

## 2026-11-30: Cancellation deadline chosen per event

- **Decision:** Each event has `cancellation_hours`: `0` (until the start, the default), `24` or `48`. Cancelling at or after the start minus that many hours returns 409 `CANCELLATION_CLOSED`; after the start it stays `EVENT_STARTED`. The value in force when the attendee cancels applies, so an organizer who tightens it later tightens it for existing reservations too. Events stored before the field existed read as `0`. The form offers the three values in a select, and the event page shows the rule. The brief was changed for this at the project owner's request.
- **Reason:** Real platforms let the organizer choose. Three fixed values keep the form simple and the rule easy to read. Without payments, the default stays "until the start", because a late cancellation frees a seat while a no-show wastes it.
- **Rejected:** One deadline for every event (strict without a reason for free events), any number of hours (harder to read, little gain), keeping the deadline that was in force when the reservation was made (needs a copy on each reservation for a case that rarely matters).

## 2026-11-30: Reservations in the browser

- **Decision:** The event page has a "Reservation" block in its side column: sign in link for guests, a link to the reservation list for the event's own organizer, the caller's reservation with a cancel button while the deadline has not passed, "Sold out", or a seat select (1 up to six or the seats left, whichever is less) with Reserve. Cancelling asks first, inline, with the shared `ConfirmAction`. After a reservation changes, the event page, the event lists and every reservations query are refreshed. Rendering reads the time from `useNow`, which updates every minute, so a deadline that passes while the page is open shows as passed. `/me/reservations` and the organizer's list keep their tab or status filter and page in the URL and share one `Pager` that links to the current route.
- **Reason:** The seat count changes with every reservation, so the lists must not show an old count. `new Date()` during render makes output depend on when React happens to render; one clock per component, updated on a timer, is predictable and testable.
- **Rejected:** A modal for reserving (one select and a button fit in the column), optimistic updates (the seat check is the server's, and a refused reservation must not flash as done).

## 2026-12-02: Favorites

- **Decision:** One row per user and event with a unique index; `PUT` is an upsert and a duplicate key error counts as success. Only a published event can be saved (`EVENT_CANCELLED`, `EVENT_NOT_PUBLISHED`), but `DELETE` never looks at the event. `/me/favorites` splits into upcoming and past like reservations, sorts by the event's start and keeps cancelled events, marked as such. `is_favorite` is on lists and single event reads, filled with one query per page; responses to create, edit, publish and cancel leave it out. Deleting an event deletes its favorites in the same transaction.
- **Reason:** Someone who saved an event should notice that it was cancelled, and must be able to remove it. A change response with `is_favorite: false` by default would be wrong for an organizer who saved their own event.
- **Rejected:** Sorting by when the event was saved (the date of the event matters more), a favorites array on the user (grows without limit and needs its own paging).

## 2026-12-02: The heart in the browser

- **Decision:** The heart changes at once in every cached list and event page. If the server refuses, only that event goes back, and the reason shows beside the heart. Clicks on one heart are sent one by one (mutation `scope`). Queries are refreshed when the last running heart finishes. The heart is a toggle button with a constant name and `aria-pressed`, placed beside the card's link. Guests do not see it. After sign in or sign up all cached queries are dropped.
- **Reason:** Restoring a whole snapshot would also undo another heart clicked in the meantime. Without an order, a quick save and remove could reach the server reversed. A guest's cached event lacks the user's reservation and favorites, and stayed on screen for up to 30 seconds after signing in.
- **Rejected:** A heart for guests that leads to sign in (24 more tab stops per page), optimistic reserving (see "Reservations in the browser").

## 2026-12-02: Cached answers follow the user

- **Decision:** One subscription to the auth store resets every query when the user's id changes. Queries on screen are fetched again. Login, register and sign out no longer clear the cache themselves. This replaces the last sentence of the decision in "The heart in the browser".
- **Reason:** An expired session, or another tab signing in as someone else, changed the user without clearing anything. A new token for the same user must not cause a reload.
- **Rejected:** `removeQueries` or `clear` (a mounted page keeps showing its old answer and does not ask again).

## 2026-12-02: Times in whole milliseconds

- **Decision:** `utcnow()` drops microseconds.
- **Reason:** MongoDB stores milliseconds, so the response to a create differed from every later read of the same document.
- **Rejected:** Reading each document again after writing it.

## 2026-12-02: Reviews

- **Decision:** The reservation is checked inside the transaction that inserts the review. `rating_avg` and `rating_count` are computed from the reviews with an aggregation in that transaction, and the average is stored unrounded. Editing needs only authorship, so an author can still correct a review after the event was cancelled. Admins may delete but not edit someone else's review. `my_review` is on the event page only.
- **Reason:** Every review change writes the event document, so concurrent changes conflict and MongoDB retries one of them. A rounded average could come out unchanged, and MongoDB skips a write that changes nothing, so the conflict would be missed.
- **Rejected:** Adjusting the average with running sums (a mistake would stay forever), computing it on each read (slow, and lists sort by it).

## 2026-12-02: Reviews in the browser

- **Decision:** The section shows once the event has ended, below the facts. The caller's own review, or the form, comes first and is left out of the list. More reviews load with a "Show more reviews" button (10 at a time), not with a page in the URL. The rating input is five radio buttons. Cards show the rating only when there are reviews.
- **Reason:** The same page will also hold comments, and two page numbers in one URL are confusing. Radio buttons work with a keyboard and screen readers without extra code.
- **Rejected:** Clickable stars (custom keyboard handling), infinite scroll (the footer and comments would be hard to reach).

## 2026-12-02: Comments

- **Decision:** A top-level comment keeps an internal `reply_count`. Adding and deleting a reply change it in the same transaction. A deleted comment with replies loses its text and author in the database too, and disappears when its last reply is deleted. It takes no more actions (404). For everyone except moderators, a hidden top-level comment takes its replies with it, and its author can no longer edit or delete it. Admins may delete but not edit other people's comments; organizers may only hide them. A cancelled event keeps its comments and takes no new ones. All replies of a thread are returned with it. The index is `event_id, parent_id, created_at, _id` instead of the brief's `event_id, created_at`, because lists always filter on `parent_id`. Deleting an event deletes its comments.
- **Reason:** A reply and a delete of its parent both write the parent, so MongoDB makes one wait for the other and a reply is never left without a parent. The brief says hidden comments are shown to nobody but moderators; replies to a comment nobody can see make no sense, and a "hidden" label would still reveal it.
- **Rejected:** Counting replies at delete time (a reply inserted at that moment is missed), keeping the text of deleted comments (the user asked for it to be gone), a page of replies per thread (more requests for a case that is rare at this size).

## 2026-12-02: Comments in the browser

- **Decision:** One `CommentForm` serves new comments, replies and edits. A form that opens on request takes the focus. Threads load ten at a time with "Show more comments", like reviews. The query key is `['comments', eventId]`, not nested under `events` as the brief suggests.
- **Reason:** A new comment changes nothing else on the page, so refreshing the event and its lists would be wasted requests.
- **Rejected:** Optimistic posting (the text stays in the form until the server has it, so nothing is lost on an error).
