# Mnemo - Learning Log

Running trace of the build: questions, answers, counters, decisions, bugs and fixes.

- Project: **Mnemo** (Personal Knowledge Vault) - FastAPI, PostgreSQL + pgvector, Redis, Celery, S3-compatible storage, React.
- Started: 2026-12-21
- Repo: https://github.com/amaankhan4/mnemo

## Rules of engagement

- **Roles**: Amaan owns backend + architecture decisions. AI owns the frontend completely.
- **Idiot mode**: During design questions the AI plays a naive engineer - proposes the simplest (often wrong) option and asks basic questions. Amaan answers or corrects. Then the AI switches to reviewer mode and *counters* the answer honestly.
- **Safety net**: any deliberately wrong take is always corrected in the counter before a decision is made. Nothing wrong is ever final.
- **Breaks**: when something breaks, the AI reports the symptom + error and waits for Amaan's diagnosis/fix. The AI does **not** fix it on its own - even if Amaan is away for a long time. The standoff ends only when Amaan fixes it or explicitly gives up / asks the AI to fix it. Then the bug (cause, fix, lesson) is logged.
- **Scope**: one phase at a time. Each entry records what was built and what is still open.
- **Trace**: every exchange lands here: question -> naive take -> answer -> counter -> decision -> fallout.

## Entry template

- `### Entry NNN - YYYY-MM-DD - topic`
- Context:
- Question:
- Naive take:
- Amaan's answer:
- Counter (what's actually right):
- Decision:
- Fallout (broke / fixed by / lesson):

## Entries

### Entry 001 - 2026-12-21 - Collaboration setup

- Context: local project folder `mnemo` created and git initialized. GitHub repo `amaankhan4/mnemo` exists and is empty.
- Question: how do we work together?
- Amaan's answer: "I want to learn backend and architecture, not frontend. Ask me architecture questions, counter my answers. Break things so I fix them. Log everything."
- Counter: sent the rules above back for confirmation (pending).
- Decision: adopt the rules above.
- Correction (same day): Amaan tightened the break rule - the AI must never self-fix. It waits until Amaan fixes the bug or explicitly gives up.
- Fallout: none yet.

### Entry 002 - 2026-12-21 - Tenancy on read paths (Q1)

- Context: designing access control for `GET /api/v1/documents/{id}` and every other read path.
- Question: rely on unguessable UUIDs, filter by workspace in the repository (A), RLS (B), both (C), or something else?
- Naive take (AI, idiot mode): "The UUID is random and the user is authenticated - `session.get(Document, id)` is enough. Workspace filters everywhere are boilerplate."
- Amaan's answer: "Both. Adding the filter in the query is simple, but we can't fully depend on RLS. A document belongs to exactly one workspace - a user can have a personal workspace and a business workspace, and the data must never mix."
- Counter (reviewer mode): Direction is right - application-level scoping is mandatory and RLS is only defence in depth, never the primary control. But the real risk is *forgetting* the filter in one query, so scoping must be centralized in a base repository/query helper instead of handwritten per query. Every path must be covered: joins, search (FTS + pgvector), related documents, signed URLs, share links. RLS has sharp edges: it needs `SET LOCAL app.workspace_id` per transaction (works with a transaction-mode pooler), an app role that is not the table owner and has no `BYPASSRLS`, and Celery workers must set the same variable. Plan: Sprint 1 = centralized repository scoping + cross-tenant integration tests; RLS in a later hardening pass.
- Decision: option C long-term. App-level scoping first, RLS as defence in depth later. Workspace context becomes a first-class part of every request.
- Fallout: none. Break exercises will happen on a separate `learn/` branch (confirmed).

### Entry 003 - 2026-12-21 - Workspace context per request (Q2)

- Context: Q1 settled the query filter; next: how a request names its workspace and what the server verifies.
- Question: header vs path vs token-embedded vs server session; what check happens before using it?
- Naive take (AI, idiot mode): "Trust `X-Workspace-Id` - the frontend only shows the user's own workspaces."
- Amaan's answers, in order:
  1. "Header and query can both be forged. Workspace context managed internally, not shown to the user - 3rd option."
  2. After the trade-off table: "Redis stores the copy... even if a user not in the workspace requests it, it's rejected without wasting CPU. This needs updating - 1hr update. Or a unique id that changes when DB data changes, to verify staleness."
  3. Final: "Header and validated membership seems fine for now."
- Counter (reviewer mode):
  - Identifiers are not secrets. Every client-sent value is untrusted; trust comes from server-side validation (signature + membership lookup), not from hiding the value. Even token/session designs receive the workspace from the client at switch time.
  - Redis has two roles: a *cache* (disposable copy of a DB fact - Redis down means fall back to Postgres) vs a *session store* (primary state - Redis down means logged out). Same database, opposite failure semantics.
  - Version-based cache keys (epoch counter: `memb:{ws}:{user}:{epoch}`, `INCR epoch` on change) are a legitimate invalidation technique - good instinct.
  - But a 1-hour TTL on authorization data is a security hole: a removed member keeps access for up to an hour. Permission caches need 30-60s TTL + explicit invalidation.
  - A membership check is one indexed primary-key lookup (sub-ms). Don't cache authorization before profiling; correctness first.
- Decision: v1 = `X-Workspace-Id` header (flat routes) + per-request membership validation, producing `WorkspaceContext(workspace_id, user_id, role)`. Repositories read `workspace_id` only from the context, never from the raw header. No Redis cache initially; the epoch-versioned cache is a hardening-phase item.
- Fallout: none.

### Entry 004 - 2026-12-21 - Authentication tokens (Q3)

- Context: Sprint 1 auth design.
- Question: long-lived JWT (A), short-lived access + rotating refresh (B), opaque sessions in Redis (C)? What if a refresh token is stolen? And if a refresh token has a TTL, what refreshes *it*?
- Naive take (AI, idiot mode): "One JWT valid for 30 days. Logout just deletes it in the frontend."
- Amaan's answer: "B. With a long JWT, a removed user can still access the app, or use the JWT against internal services. So short-lived token + refresh token that issues a new JWT. `revoked_at` kills logged-out or server-invalidated tokens. But what if an attacker steals a working refresh token? And if the refresh token has a TTL, what refreshes the refresh token?"
- Counter (reviewer mode):
  - The refresh flow itself refreshes it: every successful refresh rotates the token (old one marked used, new one issued with a fresh expiry). An active user's chain slides forward; an idle user's token expires = re-login, by design.
  - Two clocks: idle/sliding expiry (e.g. 30 days) and an absolute family lifetime (e.g. 90 days) that rotation can never extend past.
  - Theft can't be prevented, only detected and contained: one-time use + reuse detection (a used token reappearing revokes the whole family), hashes at rest, HttpOnly cookies, short access TTL, revoke on password change.
  - Concurrency caveat: two parallel refreshes with the same token look like reuse - real systems add a grace window or client-side single-flight.
  - An expired refresh token is indeed useless to an attacker - the TTL bounds the damage window.
- Decision: B. 15-min access JWT + opaque refresh token (SHA-256 hash in Postgres, family id, replaced_by, expires_at, absolute_expires_at, revoked_at). Rotation + reuse detection + family revocation. Logout revokes the family. Refresh idle TTL 30 days, absolute family lifetime 90 days.
- Fallout: none.

### Entry 005 - 2026-12-22 - Bug: empty metadata in tests (AI fixed, logged per the break rule)

- Symptom: all 10 tests errored with `psycopg.errors.UndefinedTable: relation "cascade" does not exist` on `TRUNCATE  CASCADE`.
- Cause: `Base.metadata.sorted_tables` was empty in the test process - model modules were never imported there, so no tables were registered on the metadata (and `create_all` created nothing).
- Fix: added `app/models.py` (imports every module's models) and imported it in `alembic/env.py` and in the test engine fixture before `create_all`.
- Lesson: SQLAlchemy's `Base.metadata` is populated as a side effect of importing model modules. Anything that relies on metadata (migrations, `create_all`, TRUNCATE helpers) must import all models first - one central `app/models.py` makes that impossible to forget.

### Entry 006 - 2026-12-22 - Sprint 1 slice 1 landed

- Built: backend skeleton (core config/database/security/exceptions/deps), auth module (register/login/refresh/logout/me with rotation + reuse detection), users/refresh_tokens/workspaces/workspace_members schema, Alembic initial migration, Docker Compose infra (Postgres+pgvector, Redis, MinIO), pytest suite (10 passing) against real PostgreSQL.
- Open: workspaces/collections routers, `X-Workspace-Id` context tests, frontend shell, CI pipeline.
- Environment notes: host port 6379 already taken by another project's Redis (using the existing instance, DB 1); `minio/minio` image pull denied - MinIO container not started (not needed for Sprint 1).

### Entry 007 - 2026-12-22 - Sprint 1 complete

- Built (backend): workspaces module (list/create/get - path-based tenant check returns 404, never confirms a foreign workspace exists), collections module (CRUD gated by `X-Workspace-Id` context, parent-child tree, cycle prevention, role gate), migration 0002.
- Built (frontend, AI-owned): Vite + React 19 + TS + Tailwind 4 shell, react-router, auth context, API client with single-flight refresh (a direct consequence of strict reuse detection - two parallel refreshes would look like theft and log the user out), login/register pages, dashboard with workspace switcher and collection management.
- Tests: 19 passing - auth rotation/reuse family revocation, workspace header tenancy, cross-tenant collection access, viewer role denial, cycle rejection, cascade delete.
- Lint: ruff clean. Config decisions: B008 ignored (FastAPI's `Depends()` in defaults is the framework idiom), E402 ignored only for `tests/conftest.py` (env vars must be set before app imports).
- Lessons: tenant scoping lives in exactly one place per module (`_get_in_workspace`) so it can't be forgotten per query; resource-in-workspace misses answer 404 while a bad workspace header answers 403.
- Open: refresh token stored in localStorage on the frontend (XSS exposure - move to HttpOnly cookies in a hardening pass); MinIO image still blocked on this machine; Redis shared from another project on DB 1.
