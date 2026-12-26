# Mnemo - Learning Log

Running trace of the build: questions, answers, counters, decisions, bugs and fixes.

- Project: **Mnemo** (Personal Knowledge Vault) - FastAPI, PostgreSQL + pgvector, Redis, Celery, S3-compatible storage, React.
- Started: 2026-12-21
- Repo: https://github.com/amaankhan4/mnemo

## Rules of engagement

- **Roles**: Amaan owns backend + architecture decisions. AI owns the frontend completely.
- **Idiot mode**: During design questions the AI plays a naive engineer - proposes the simplest (often wrong) option and asks basic questions. Amaan answers or corrects. Then the AI switches to reviewer mode and *counters* the answer honestly.
- **Safety net**: any deliberately wrong take is always corrected in the counter before a decision is made. Nothing wrong is ever final.
- **Breaks**: when a bug is learning-worthy (logic, design, data, concurrency, security - non-obvious cause), the AI reports the symptom + error and waits for Amaan's diagnosis/fix. The AI does **not** fix it on its own - even if Amaan is away for a long time. The standoff ends only when Amaan fixes it or explicitly gives up / asks the AI to fix it. Mechanical noise (typos, lint, missing imports, env setup) is fixed by the AI and logged; any fixed bug stays replayable later on the `learn/` branch.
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
- Addendum (2026-12-25, Q during deployment slice): "Why is the refresh token in the API response?" Because the transport implemented for B is body-based: `/register` and `/login` return `{access_token, refresh_token, user}`, `/refresh` takes the refresh token in JSON and returns a rotated pair, `/logout` takes it in JSON. A public SPA has to receive the refresh token somehow to call `/refresh`; it stores both tokens in `localStorage` (`frontend/src/api/client.ts`) and sends `Authorization: Bearer` on API calls. The refresh token is an opaque `secrets.token_urlsafe(48)` value, stored server-side only as SHA-256; the access token is a short-lived JWT. Tradeoff: JS-readable tokens mean any XSS on the origin can read the refresh token (CSP + React escaping + 15-min access TTL + rotation/reuse detection contain but do not remove that). Stronger alternative: deliver the refresh token in `HttpOnly; Secure; SameSite` cookie scoped to `/api/v1/auth`, return only the access token in the body, and protect `/refresh` and `/logout` from CSRF (SameSite + Origin/header check; same-origin Caddy makes this feasible in prod). That is a design change + migration of the frontend client and tests, not a bug fix - decide in the security-hardening slice if wanted. Also: never log auth response bodies; pasting a live refresh token in chat is equivalent to sharing the session (logging out revokes the family).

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

### Entry 008 - 2026-12-22 - Sprint 2 ingestion architecture Q&A (round 1)

- Context: five design questions asked before writing ingestion code (queue, crash recovery, idempotency, upload path, chunking/reindexing).
- Q1 queue - Amaan: "BackgroundTasks has no retry; for third-party-dependent tasks use Celery; not aware of Postgres-backed queues." Counter: Celery retries are application-level (`self.retry` / autoretry), not automatic replay; `acks_late` + visibility timeout give at-least-once redelivery, which *requires* idempotent tasks. A Postgres queue (`FOR UPDATE SKIP LOCKED`, Procrastinate, pgqueuer) gives transactional enqueue and SQL-debuggable state - slower throughput, plenty for this scale. Redis is transport; Postgres is the ledger.
- Q2 recovery - Amaan: "Manual restart; scheduler scans stale jobs; Postgres should be source of truth; Celery retries failed jobs." Counter: leases (claim + expiry + heartbeat), a sweeper requeues expired leases and increments attempts, max attempts -> dead letter. Fencing token: a slow-but-alive worker and its replacement must not both write results. Redelivery can duplicate work -> idempotency again.
- Q3 idempotency - Amaan: "On retry, delete existing chunks then insert." Counter: only safe if delete+insert is one transaction; better to upsert on `(document_id, version_id, chunk_index)` or write an immutable new version and flip a pointer atomically. Keep extraction outside the DB transaction, do one short write tx at the end. Duplicate upload by content hash -> 409 with the existing document id.
- Q4 upload - Amaan: "File details in DB, the rest in object storage or vector DB; what are we verifying in a 200MB file?" Counter: metadata in DB, bytes in S3, chunks + vectors in DB. Verify magic bytes (not extension / declared Content-Type), stream the file to compute SHA-256 + sniff the header + enforce the size limit without loading it into RAM. Enqueue-after-commit needs an outbox sweep (the job row in Postgres is the outbox).
- Q5 chunking - Amaan: "Not simple - cross-page context, tree chunking or clustering; not sure of the trap." Counter: v1 = paragraph-aware windows with overlap + metadata (page_start/page_end, heading path, char offsets - citations need offsets); clustering later, judged by the search eval. The trap: a new embedding model = new vector space and dimension; old and new vectors are incomparable -> store embedding_model + chunking_version per chunk, reindex into a new generation while old search serves, then flip. Chunks without embeddings must stay keyword-searchable.
- Decisions so far: Postgres = source of truth for job state (agreed). Queue choice, recovery, idempotency, upload flow and chunking are still open.

### Entry 009 - 2026-12-22 - Ingestion decisions locked

After the round-1 counters, Amaan said "continue", so the proposed design is locked (vetoable any time):

1. **Queue**: Celery + Redis as transport, Postgres `processing_jobs` table as the ledger. Enqueue-after-commit is backed by an outbox sweeper.
2. **Recovery**: leases (`lease_expires_at` + heartbeat), a sweeper requeues expired leases, `attempts` counter, max attempts -> `FAILED` (dead letter). Fencing: writes carry the attempt id and stale attempts are rejected.
3. **Idempotency**: chunk writes upsert on `(document_id, version_id, chunk_index)` (later: immutable version + pointer flip). Extraction happens outside the DB transaction; one short write transaction at the end. Duplicate upload -> 409 with `existing_document_id`.
4. **Upload**: metadata in Postgres, bytes in object storage, chunks + vectors in Postgres. Magic-byte validation, streaming hash + size enforcement. 202 Accepted.
5. **Chunking**: structure-aware windows for v1; chunks carry page range, heading path, char offsets, chunking version and embedding model. Reindex into a new generation, then flip.

- Fallout (same day): `test_duplicate_upload_conflicts` failed - `ConflictError` had no `details` parameter but the upload service raised it with `existing_document_id` -> `TypeError`. Fixed by widening the exception signature. Lesson: exception classes are part of a module's contract; when a caller needs structured details, extend the class instead of bypassing it with a raw `ApiError`.

### Entry 010 - 2026-12-22 - Break policy refined (middle mode)

- Context: Amaan noticed the AI had been fixing bugs despite the "never self-fix" rule.
- Amaan's decision: middle mode - "if you see any bug that will let me learn or understand the working of code, then wait. If not, just log and we can replay later."
- Rule now: learning-worthy bugs (logic/design/data/concurrency/security) -> AI stops and hands over the error + code. Mechanical noise -> AI fixes and logs.
- Replay: fixed bugs from Entries 005 and 009 (metadata-empty bug, ConflictError contract bug) are queued for replay on the `learn/` branch whenever Amaan wants the exercise.

### Entry 011 - 2026-12-22 - OPEN break: sweeper test fails (waiting for Amaan)

- Symptom: `test_sweeper_requeues_expired_lease` fails - `sweep_jobs()` returns `[]` although the expired lease row exists.
- Evidence: the row is `status='processing'`, `lease_expires_at` one minute in the past (verified by direct SELECT); the expired-lease query does find it; the dispatch list is empty.
- Where: `backend/app/modules/ingestion/pipeline.py`, `sweep_jobs()` - ORM objects are mutated in a loop, then a second SELECT runs in the same transaction before `commit()`.
- Hint given: check `SessionLocal`'s configuration in `app/core/database.py`; what does the second SELECT see before commit?
- Status: WAITING for Amaan's fix (middle-mode rule). Not fixed by the AI. Work in this slice is uncommitted until the suite is green.
- Attempt 1 (Amaan): appended in the loop and removed the dispatch query -> `test_sweeper_dispatches_pending_jobs` failed (fresh pending jobs never enter the expired loop); also `job.status` checks after assignment read in-memory values, making some branches dead code.
- Resolution (Amaan): restored the dispatch query and added `db.flush()` before it. 49 tests green.
- Lesson: with `autoflush=False`, ORM changes are invisible to the next SQL statement until flush; and deriving a dispatch list from DB state (one rule) beats appending from control flow (two sources that drift).

### Entry 012 - 2026-12-23 - Dispatcher wiring + keyword search foundation

- Built: Celery beat schedule (`sweep-jobs` every 60s - the outbox relay; the API never talks to the broker) + dispatcher tests. Search module: `POST /search` with `websearch_to_tsquery`, `ts_rank_cd` ranking, `ts_headline` snippets, filters (collection_ids, document_types, created_after), pagination with total.
- Schema: `document_chunks.search_vector` is a Postgres **generated column** (`to_tsvector('english', text)`) with a GIN index - the DB keeps it in sync, application code cannot forget to update it.
- Decisions: `websearch_to_tsquery` (never raises on user input, supports quotes/OR); `semantic`/`hybrid` modes return `400 SEARCH_MODE_UNAVAILABLE` until embeddings exist; search is workspace-scoped and only returns chunks of READY documents.
- Bugs fixed (mechanical): `ts_headline` has no `Ellipsis` option (DataError) - removed; zip strict + line length lint.
- Tests: 57 passing.
- Open: embeddings + pgvector + RRF hybrid ranking, URL import, OCR.

### Entry 013 - 2026-12-24 - Research note: GraphRAG Zero (Microsoft)

- What: the latest GraphRAG generation. Evolution: LLM-built entity graph -> NLP co-occurrence fast indexing -> LazyGraphRAG (all LLM work deferred to query time; indexing ~0.1% of full GraphRAG's cost) -> **GraphRAG Zero** (graph derived from text-embedding geometry; no LLM at index time; can retrieve without LLM at query time; sub-second context assembly).
- Evaluation (BenchmarkQED): answer quality via comprehensiveness/diversity/empowerment; retrieval via cluster recall vs chunk precision. Reported at a 50-chunk budget: global assertion coverage 53.4% (vector RAG) vs 57.4% (GraphRAG Zero) - but vector RAG kept higher chunk precision.
- Relevance to Mnemo: (1) confirms precise chunk retrieval is the right P0 for citable answers; (2) the LLM-free embedding graph is a cheap future retrieval expansion (kNN graph over chunk embeddings, query expansion, related documents P1); (3) reinforces the spec's evaluation-first rule - don't claim hybrid beats keyword until measured; (4) global-sensemaking questions are a later, LLM-optional AI-assistant mode.
- Decision: no change to the current plan. Park graph retrieval for the related-docs/knowledge-graph milestone; adopt the evaluation discipline now.

### Entry 014 - 2026-12-24 - Embeddings, pgvector and hybrid search

- Decision: embedding runtime = **fastembed** (ONNX, no torch) behind our own `EmbeddingProvider` abstraction; model `BAAI/bge-small-en-v1.5`, 384 dims, configurable. The spec suggested sentence-transformers - the abstraction is the architecture, the runtime is swappable in one class.
- Schema: `document_chunks.embedding VECTOR(384)` + HNSW index (`vector_cosine_ops`), with `CREATE EXTENSION vector` in the migration. The dimension is hardcoded in the migration (migrations must be deterministic); a model change means a new embedding generation + reindex.
- Pipeline: chunks are embedded at ingest; if embedding fails the document still becomes READY and chunks stay keyword-searchable - AI is an enhancement, never a dependency.
- Search: semantic mode = pgvector cosine distance (score = 1 - distance); hybrid = **RRF (k=60)** over the keyword + semantic candidate lists - rank-based fusion needs no calibration between incomparable scores. Hybrid `total` is the fused candidate count (documented approximation).
- Tests: 62 passing, including a deterministic bag-of-words fake embedder (crc32 buckets) so CI never downloads a model.

### Entry 015 - 2026-12-24 - Search evaluation set (first run)

- Built: `backend/eval/` - `dataset.json` (8 documents, 10 labelled queries with graded relevance 2/1), `metrics.py` (recall@k, MRR, nDCG@k), `run_eval.py` (ingests through the real upload + processing pipeline into an isolated "Eval" workspace and compares keyword vs semantic vs hybrid). Metric unit tests added.
- Results (10 queries): keyword R@5=0.250 MRR=0.300 nDCG@10=0.283; semantic R@5=1.000 MRR=1.000 nDCG@10=0.996; hybrid identical to semantic.
- Honest reading: the corpus is too small and too easy - with 8 documents and mostly one relevant document per query, semantic retrieval saturates and hybrid cannot show any benefit over it. Keyword loses on paraphrased queries (expected) and wins where exact terms exist ("gin index").
- Lesson: an evaluation that everyone passes discriminates nothing. The next iteration needs more documents, distractor documents that share vocabulary, and queries where exact-term matching matters - only then can "hybrid beats both" be claimed or rejected.
- Tests: 66 passing.

### Entry 016 - 2026-12-25 - Deployment slice + OPEN break: Celery worker registers no tasks (waiting for Amaan)

- Built (uncommitted deployment slice): production `docker-compose.prod.yml` (web/Caddy, api, worker, beat, db/pgvector, redis; only web publishes 80/443; external S3-compatible bucket required), backend + frontend Dockerfiles (ONNX embedding model baked into the backend image, non-root users), `frontend/Caddyfile.prod` (auto HTTPS, CSP, same-origin `/api` + `/health` proxy, per-route request body caps: uploads = `UPLOAD_BODY_LIMIT` 64MB, other API JSON = 1MB), `.env.production.example`, `deploy/backup.sh` + `deploy/restore.sh`, `docs/deployment.md`, a CI job that validates the prod Compose file and builds the production images, plus app changes: `/health/ready` DB readiness probe, production refuses short/default `SECRET_KEY`, configurable `OBJECT_STORAGE_REGION` (Cloudflare R2 expects `auto`). 76 tests green, ruff clean, images build, stack comes up healthy.
- Design calls: external S3-compatible storage in prod instead of a bundled MinIO container (keeps a 4 GB co-hosted VPS lean, survives VPS loss, no default credentials); Redis is non-persistent + `noeviction` because Postgres `processing_jobs` is the source of truth; Caddy owns the edge so the frontend and API share an origin (no CORS needed in prod); upload size limited at two layers (Caddy 64MB body cap, API `MAX_UPLOAD_MB` 50MB); embedding model baked in at build time so runtime never needs Hugging Face; worker concurrency defaults to 1 on small hosts; single beat instance; co-hosting two stacks on one VPS needs one shared edge proxy - not wired yet, documented as a limitation.
- Mechanical bug found & fixed during smoke test (AI-owned config): `GET /health` through Caddy returned the SPA `index.html` instead of the API liveness JSON. Caddy `path /health/*` matches `/health/...` but not the bare `/health`, so it fell through to the SPA fallback. Fixed by matching `/health /health/*` explicitly; rebuilt the web image (`/health/ready` had masked it).
- Smoke test so far through Caddy (`MNEMO_DOMAIN=localhost`, internal CA): health endpoints, CSP/security headers, SPA fallback + hashed asset caching, HTTP->HTTPS redirect, register/workspace, upload `202` and the original bytes landing in the S3-compatible bucket - all pass. Then the document stays `pending` forever.
- Symptom: `processing_jobs` row stays `pending` / `attempts=0`; beat logs show `Scheduler: Sending due task sweep-jobs (ingestion.sweep_jobs)` every 60s; worker logs `Received unregistered task of type 'ingestion.sweep_jobs'` and `KeyError: 'ingestion.sweep_jobs'` ("The message has been ignored and discarded").
- Evidence: the running worker's startup banner has an empty `[tasks]` section and `celery inspect registered` returns `- empty -`. On the host, `from app.workers.celery_app import celery_app` registers zero app tasks; importing `app.workers.tasks` afterwards registers both `ingestion.process_document` and `ingestion.sweep_jobs`. Beat does not need the task registry (it sends task names as strings), so it looks healthy while the worker discards every message. The Redis queue is empty (messages consumed and discarded), so this is not a broker, database or Compose problem.
- Where: `backend/app/workers/celery_app.py` creates the Celery app and configures the beat schedule, but never imports `app.workers.tasks` (and does not pass `include=` or call `autodiscover_tasks`); `app/workers/__init__.py` is empty. The `@celery_app.task(...)` decorators in `app/workers/tasks.py` only run if that module is imported in the worker process.
- Why tests missed it: `tests/test_dispatcher.py` calls `sweep_jobs()` / `sweep_jobs_task()` in-process (and patches `.delay`) and the beat-schedule test only checks the config dict. Nothing asserts that task names are registered on the Celery app, and no test runs a real worker. The README's dev worker command (`celery -A app.workers.celery_app worker ...`) hits the same error - live ingestion through worker + beat was never actually exercised before this smoke test.
- Hint: `celery -A app.workers.celery_app` imports only the module that defines the app; the `@celery_app.task` decorators in `tasks.py` only run if that module is imported in the worker process. Look at how a Celery app declares the task modules a worker must load (instead of depending on another import happening first), and think about what unit test would have caught this - the app's registered task names can be inspected without a broker or worker.
- Status (break 1): RESOLVED (Amaan). Not fixed by the AI. Deployment slice and smoke script remain uncommitted; the smoke stack is still running locally for an immediate retest after the fix (rebuild backend images, `up -d`, re-run smoke).
- Attempt 1 (Amaan): added `include=["tasks"]` to `celery_app.conf.update(...)`. Wrong value - `include` entries are dotted module paths, so a worker would fail with `ModuleNotFoundError: No module named 'tasks'` (the fresh-interpreter check showed `before loader: []`).
- Resolution (Amaan): changed it to `include=["app.workers.tasks"]`. A fresh interpreter that imports only `app.workers.celery_app` and runs `celery_app.loader.import_default_modules()` now registers both `ingestion.process_document` and `ingestion.sweep_jobs`; 76 tests green, ruff clean. AI added the missing regression test `backend/tests/test_worker_bootstrap.py` (spawns a fresh interpreter importing only the worker app). Lesson: a task registry is process-local; a decorator only runs if its module is imported in that process, and in-process tests can hide that if they import the module themselves.
- Second smoke test (after rebuilding backend images with the include fix): beat fires, `ingestion.sweep_jobs` succeeds and dispatches `ingestion.process_document` for both pending jobs - then the worker raises for every job. New OPEN break below.
- Symptom (break 2): `ingestion.process_document` crashes; both `processing_jobs` rows stay `pending` with `attempts=0`, so the document never becomes READY.
- Error: `sqlalchemy.exc.NoReferencedTableError: Foreign key associated with column 'documents.collection_id' could not find table 'collections' with which to generate a foreign key to target column 'id'` - traceback: `workers/tasks.py:9 process_document_task` -> `ingestion/pipeline.py:133 process_document_job` -> `pipeline.py:54 claim_job` (`db.commit()`), raised from `sqlalchemy/orm/persistence.py` while flushing the dirty `Document` row.
- Evidence: in a fresh interpreter that boots only the worker app (`from app.workers.celery_app import celery_app; celery_app.loader.import_default_modules()`), `Base.metadata.tables` contains only `['document_chunks', 'documents', 'processing_jobs']`. Resolving the foreign keys in that state fails on `documents.created_by` -> `users` (and `documents.workspace_id` -> `workspaces`, `documents.collection_id` -> `collections` are equally missing). After `import app.models`, all 8 tables register and the foreign keys resolve. `sweep_jobs` works because it only touches `processing_jobs`; `claim_job` is the first worker code to flush a `Document`. Not a Compose/DB/credentials problem - migrations ran on the same database.
- Where: `backend/app/workers/celery_app.py` now loads `app.workers.tasks`, which imports `ingestion.pipeline`, which imports only `app.modules.documents.models`. SQLAlchemy resolves every `ForeignKey("table.column")` against the process-wide `Base.metadata`, and the target models (`collections`, `workspaces`, `users`) are never imported in the worker process. `backend/app/models.py` exists to import every module's models but is only imported by `alembic/env.py:10` and `tests/conftest.py:35`. The API process works because its routers import all modules' models; the README's dev worker command (`celery -A app.workers.celery_app worker ...`) hits the same crash.
- Why tests missed it: `tests/conftest.py` imports `app.models` before any test runs, so `Base.metadata` is already complete in the pytest process; `test_processing.py`/`test_dispatcher.py` call `claim_job()`/`process_document_job()` in that process and never notice the worker boots without the other models. Same root shape as break 1: module-import side effects that every process needs, masked by pytest importing them for its own fixtures.
- Hint: any process that uses the ORM needs the complete model graph registered before the first flush, because foreign keys can point at tables whose model modules the current import chain never touches. `app/models.py` already exists for this and says who currently imports it; decide where the worker bootstrap should load the model registry so a worker started with `celery -A app.workers.celery_app` (or the test suite, or any future entry point) cannot miss it, without putting app-wide bootstrap into `pipeline.py`. Regression test: a fresh-interpreter test next to `test_worker_bootstrap.py` that boots only the worker app, runs `import_default_modules()`, then asserts every foreign key in `Base.metadata.tables` resolves (e.g. `fk.column` for each) or that all 8 tables are present - no database needed, and it fails today.
- Status (break 2): WAITING for Amaan's fix (middle-mode rule). Not fixed by the AI. Deployment slice and smoke script remain uncommitted; the smoke stack is still running locally for an immediate retest after the fix (rebuild backend images, `up -d`, re-run smoke).
- Attempt 1 (Amaan, break 2): appended minimal stub classes to `app/modules/documents/models.py` - `Workspace` (`__tablename__ = "workspaces"`), `Collections` (`"collections"`), `User` (`"users"`), each with only `id`. Worker-only fresh boot now lists 6 tables and all FKs resolve, so the worker's immediate error would be masked; but the real owning models already exist (`Workspace` in `workspaces/models.py:27`, `WorkspaceMember` :35; `Collection` in `collections/models.py:9`; `User`/`RefreshToken` in `auth/models.py:10,20`). A `MetaData` holds one `Table` per name, so `import app.models` now dies with `sqlalchemy.exc.InvalidRequestError: Table 'collections' is already defined for this MetaData instance. Specify 'extend_existing=True' to redefine options and columns on an existing Table object.` Full suite: 4 collection errors (`test_dispatcher.py`, `test_health.py`, `test_processing.py`, `test_search.py`), 0 tests run. The stubs also describe none of the real columns, so even without the collision autogenerate/schema assumptions would be wrong; and two mapped classes for the same table is a conflict, not registration. Real fix direction: load the real model modules (the existing registry `app/models.py`), do not redefine tables in `documents/models.py`.
- Resolution (Amaan, break 2): removed the three stubs from `documents/models.py` (file back to HEAD) and added `import app.models` in `app/workers/celery_app.py`, so the real model registry is loaded when the worker app is imported. AI mechanical fixes: sorted the import block and added `# noqa: F401` for ruff (I001/F401), and added the fresh-interpreter regression test `test_worker_bootstrap_registers_complete_model_graph` (boots only the worker app, asserts all 8 tables and that every foreign key resolves). Verified: fresh worker boot registers `ingestion.process_document` + `ingestion.sweep_jobs` and all 8 tables; FKs resolve; 78 tests pass; ruff clean. Lesson: SQLAlchemy tables register on `Base.metadata` at *import time* of the real mapped classes; a process that uses the ORM needs the full model graph loaded once from a single registry before flushing, and fake/stub models for existing tables collide in the shared `MetaData`.
- Status (break 2): RESOLVED. Deployment slice is uncommitted until the live smoke test (upload -> beat -> worker -> READY -> keyword/semantic/hybrid search -> 413 layers) and backup/restore rehearsal pass.
- Final verification (deployment slice, local prod stack with `MNEMO_DOMAIN=localhost` + Caddy internal CA, host ports 8080/8443 so CronPulse kept 80/443, S3-compatible moto mock on host port 9000): full smoke passed - `/health`, `/health/ready`, SPA shell + CSP/HSTS/security headers, hashed asset immutable caching, 404 for missing assets, SPA fallback, HTTP->HTTPS 308, register/workspace/auth error envelope, upload 202, beat sweep -> worker -> document READY (`attempts=1`, ~42 s), keyword/semantic/hybrid search all return the document, original bytes stored in the bucket under `workspaces/<ws>/documents/<doc>/`, 2.5 MB upload -> API 413 JSON `FILE_TOO_LARGE` (`MAX_UPLOAD_MB=2`), 4 MB upload -> Caddy 413 empty body (`UPLOAD_BODY_LIMIT=3MB`), oversized JSON body -> Caddy 413. Smoke script adjustment only: bucket assertion originally expected exactly one object and failed once previous smoke docs existed; changed to filter by the current workspace/document prefix (test-script assumption, not app code).
- Backup/restore rehearsal: `COMPOSE_ENV_FILE=.env.production deploy/backup.sh <tmp>` wrote a 26,767-byte custom-format dump + `.sha256` after verifying with `pg_restore --list`; `deploy/restore.sh <dump>` without `CONFIRM_RESTORE=yes` refused to overwrite the live DB (exit 1); restoring to a separate rehearsal DB `mnemo_restore_check` succeeded (`Restored schema revision: d0ad4f391e4a`) and row counts matched the live DB across all 8 tables (collections 1, document_chunks 4, documents 4, processing_jobs 4, refresh_tokens 6, users 5, workspace_members 5, workspaces 5); rehearsal DB dropped. Cleanup: `down -v` removed the mnemo-prod stack/volumes/network, temporary S3 mock and smoke/test env files removed; CronPulse stack untouched. Final checks: 78 tests pass, ruff clean, prod Compose config valid, frontend build passes.

### Entry 017 - 2026-12-26 - Vault UI slice (frontend, AI-owned)

- Scope: upload, document list/detail/status, collections and search in the React app. The frontend is AI-owned, so every fix below is AI-made; the backend is untouched (78 tests pass, ruff clean before and after).
- Built: `AppShell` (sidebar workspace selector, Vault/Search nav, collections list, create/delete collection, sign out) with protected routes `/`, `/collections/:collectionId`, `/documents/:documentId`, `/search`; `DashboardPage` removed. `DocumentsPage`: list, drag-and-drop/picker upload with collection target, duplicate `409` linked to the existing document, 4 s list polling while any document is non-terminal, delete document/collection with browser confirm, viewer read-only notice. `DocumentDetailPage`: document + `/status`, 3 s polling while pending, job status/attempts/job id, `failed`/`retry_pending` reasons, search shortcuts when ready, delete -> collection, 404 state. `SearchPage`: keyword/semantic/hybrid toggle, collection/type/added-after filters, URL-driven state, pagination, empty-page recovery, mode-specific empty hints, retry. `LoginPage`/`RegisterPage` restyled. `api` client gained `getErrorMessage` (a bodyless proxy 413 becomes "That upload is too large for the server to accept.") and `onAuthExpired` (failed refresh or 401 without a refresh token clears `user`, so `Protected` redirects to `/login`).
- Decisions:
  - Search state lives in the URL (`q`, `mode`, `collection`, `type`, `after`, `page`; `page_size` fixed at 20) so searches are shareable and the back button works; invalid `mode`/`type`/date values fall back safely.
  - A collection filter from another workspace is caught before searching: the page waits for the active workspace's collections, and if the id is absent shows an alert with a "Remove the collection filter" action instead of sending a request.
  - `WorkspaceContext` keeps collections keyed by workspace id and only exposes them while the key matches the active workspace (loading state otherwise), so switching workspaces never flashes or leaks the previous workspace's collections. Create/delete responses that arrive after the user switched away are ignored. Pages guard stale async responses with request keys / AbortController.
  - Keyword snippets are parsed as `<mark>...</mark>` pairs and rendered as React `<mark>` and text nodes; all other markup stays literal text. No `dangerouslySetInnerHTML` and no inline `style=` so the production CSP (`style-src 'self'`) stays intact.
  - Mode copy is factual (exact words / meaning / blended ranking) and makes no claim that hybrid beats the other modes (Entry 015).
  - Frontend test stack: Vitest 5 + jsdom + Testing Library, `npm test` = `vitest run`; `vite.config.ts` imports `defineConfig` from `vitest/config` with `restoreMocks`. `src/test/` holds a fetch mock plus a `renderVault` harness (real `WorkspaceProvider` and router, fixture workspaces/collections, unhandled requests fail as 500). `tsc --noEmit` type-checks test files too.
- Bugs found & fixed during verification (frontend, AI-owned):
  - `collectionInvalid` could be true before the workspace/collections had loaded (empty collection list with no workspace id) -> now also requires `workspaceId`.
  - The no-results search state rendered a second "Clear filters" button next to the filter-bar one -> replaced with a hint pointing at the button in the filter bar.
  - Live smoke caught a real search-submit race: changing the query and submitting sometimes sent two search requests, the first carrying the *previous* query. Cause: `submit` called `setSearchParams` (React Router applies navigations inside `startTransition`) and also bumped `retryTick` (urgent state update). React rendered the urgent update against the old URL first, the effect fired a request for the old payload, then the transition committed the new URL and fired the real request - the first was usually aborted, but could reach the server first and briefly render stale results. Fix: bump `retryTick` only when the URL cannot change (`trimmed === query && page === 1`); a changed query or page reset is driven solely by the URL change. Two regression tests added: a changed query sends exactly one request carrying the new text; re-submitting the same query refreshes.
  - Dev console showed two 404s per visit because there was no favicon -> added `frontend/public/favicon.svg` and `<link rel="icon">` in `index.html`.
  - Sidebar workspace `<select>` truncated "Name · role" to "· owr" -> options now show only the workspace name; the active role is a small badge beside the "Workspace" label.
- Verification: 36 frontend tests pass in 6 files; `npm run build` passes; no `dangerouslySetInnerHTML` or inline `style=` in `src`. CI gained a `frontend` job (`npm ci`, `npm test`, `npm run build`, Node 22) so these tests run on every push. Live browser smoke (Playwright driving headless Chrome; script kept outside the repo in a temp folder; dev stack = uvicorn + celery worker + beat + moto S3 + Vite proxy, Postgres/Redis from `docker-compose.yml`) passed twice in a row after the search-submit fix: unauthenticated redirect to `/login`, register -> empty vault, create collection, upload (202, queued, becomes READY via list polling without a refresh - observed 40-53 s, consistent with the 60 s beat sweep because the API never talks to the broker), detail page with job status/attempts/job id, duplicate upload 409 linked to the existing document, keyword search with `<mark>` highlights, hybrid and semantic searches, collection filter reaching `filters.collection_ids`, empty-result state + clear, delete document (returns to collection), delete collection, sign out clears tokens and sign in works. No page errors; only the expected 409 console error. Unit-tested only, not exercised live: viewer restrictions, bodyless proxy 413 upload error, multi-page search results.
- Open: AI provider abstraction + RAG with backend-validated citations, URL import with SSRF protection, VPS purchase/deploy deferred to the first week of next month. Tests: 78 backend + 36 frontend.




