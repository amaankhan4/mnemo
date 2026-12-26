# Mnemo

**Save anything. Find everything. Understand your knowledge.**

Mnemo is a multi-tenant personal knowledge vault: store everything you read, write and collect -
PDFs, documents, web pages, notes - and find it again. The name comes from Mnemosyne, the Greek
titan of memory.

> **Project state:** under active development. The backend ingestion and retrieval core works end
> to end, and the web app covers the full vault workflow (upload, document status, search). AI
> answers with citations and the remaining roadmap come next. See [Status](#status) for what is
> implemented and what is planned.

## What is Mnemo?

Your knowledge is scattered: PDFs in a downloads folder, documents across directories, notes in a
different app, useful pages bookmarked and never found again. Searching across all of it usually
means handing your private files to a third-party service, paying for AI features you may not
want, and settling for whatever search it offers.

Mnemo is the alternative: a **personal knowledge vault** you can host yourself or use as a
managed service. Save anything you want to remember, and find it again by keyword, by meaning, or
both. Optionally connect an AI provider to ask questions across everything you have saved and get
answers with citations pointing back to the source passages.

It is built for individuals, students, researchers and small teams who accumulate documents and
notes and want a searchable, private knowledge base they control.

### How it fits together

```
Upload a file  (URL import, notes, images: planned)
      │
      ▼
Ingestion pipeline - Celery worker + Postgres job ledger
validate → extract text → structure-aware chunking → embed locally
      │
      ├──► Postgres: document metadata, chunks, full-text index, vectors
      └──► S3-compatible storage: original files
      │
      ▼
Search: keyword · semantic · hybrid   (planned: AI answers with validated citations)
```

### Principles

- **Works without AI.** Keyword and semantic search (using a local embedding model) need no API
  key and no LLM provider. When AI is configured, it is an enhancement on top of retrieval.
- **Your data stays yours.** Embeddings run locally, original files live in object storage you
  control, and the stack is designed to be self-hosted.
- **One codebase, cloud or self-hosted.** The same API, schema and application logic serve both
  deployments; behavior differs only through configuration.
- **Degrades gracefully.** Embedding failures never block ingestion or keyword search.
- **Tenant isolation by default.** Every document, chunk and search result belongs to a workspace,
  enforced at the data-access layer and covered by cross-tenant tests.

## What works today

- **Authentication** - email/password registration and login, short-lived JWT access tokens
  (15 min), opaque refresh tokens stored hashed with rotation, reuse detection (a reused token
  revokes the whole token family), idle and absolute expiry, logout.
- **Workspaces and tenancy** - workspaces with owner/member roles; the client selects a workspace
  per request via `X-Workspace-Id`. Every data access is scoped to the request's workspace and
  foreign-workspace resources return `404`; cross-tenant isolation is covered by tests.
- **Collections and documents** - collection CRUD; document upload (`202 Accepted` with a
  processing job), status polling, listing, deletion. Upload validates magic bytes (PDF, DOCX,
  plain text), caps file size, and deduplicates by content hash (`409 DUPLICATE_DOCUMENT` with the
  existing document id).
- **Crash-safe ingestion pipeline** - Celery worker plus beat dispatcher over a Postgres
  `processing_jobs` ledger: leased jobs with attempt fencing, retry limits, stale-job sweep
  recovery, idempotent chunk replacement. PDF (PyMuPDF), DOCX (python-docx) and text extraction;
  structure-aware chunking with page ranges and character offsets, versioned.
- **Embeddings** - local ONNX model via fastembed (`BAAI/bge-small-en-v1.5`, 384 dimensions)
  behind an `EmbeddingProvider` interface; vectors live in pgvector with an HNSW cosine index. If
  embedding fails, the document still becomes `READY` and remains keyword-searchable - AI is an
  enhancement, never a dependency.
- **Search** (`POST /api/v1/search`) - three modes with filters (collections, document types,
  created after) and pagination:
  - `keyword` - Postgres full-text search (generated `tsvector` column + GIN index,
    `websearch_to_tsquery`, `ts_rank_cd`, `<mark>`-highlighted snippets).
  - `semantic` - pgvector cosine distance over chunk embeddings.
  - `hybrid` - Reciprocal Rank Fusion (`k=60`) over the keyword and semantic candidate lists.
- **Search evaluation harness** - `backend/eval/`: a labelled corpus and queries, Recall@k, MRR
  and nDCG@k metrics, and a runner that ingests the corpus through the real pipeline and compares
  all three search modes.
- **Vault UI** (`frontend/`) - React + Vite app with register/login, workspace switching and a
  protected app shell. Upload files by drag-and-drop or file picker into an optional collection
  and watch documents move from queued to ready by polling; document detail shows pipeline/job
  status, attempts and failure reasons; duplicate uploads link to the existing document. Search
  covers keyword, semantic and hybrid modes with collection/type/date filters, URL-driven state
  (shareable and back-button friendly), pagination, escaped `<mark>` highlights and factual mode
  hints. Viewers get a read-only UI, and an expired session returns to login.
- **Deployment** - `docker-compose.prod.yml` runs the full stack on one host (Caddy edge serving
  the React build with automatic HTTPS and same-origin `/api` proxying, API, worker, beat,
  PostgreSQL + pgvector, Redis) with originals in an external S3-compatible bucket. The backend
  image bakes in the ONNX embedding model, so production needs no Hugging Face access at runtime.
  Includes a `/health/ready` probe, a production guard against short/default `SECRET_KEY`, database
  backup/restore scripts and a runbook in [`docs/deployment.md`](docs/deployment.md).
- **Engineering basics** - 78 backend pytest tests (including cross-tenant isolation, deployment
  health/config checks and worker-bootstrap registry tests) and 36 frontend Vitest + Testing
  Library tests, ruff lint, Alembic migrations, Docker Compose for local infrastructure and
  production, GitHub Actions workflow (backend lint/tests, frontend tests/build, production image
  builds).

## Planned (not built yet)

- **AI assistant** - provider abstraction (OpenAI / Gemini / Ollama or platform default), RAG
  over retrieved chunks, backend-validated citations, token/cost tracking.
- **More ingestion** - URL import with SSRF protection, notes, OCR for images (image uploads are
  currently rejected because OCR is not configured).
- **Platform** - quota reservation (Redis fast path + Postgres ledger), rate limiting, plans,
  audit logs.
- **Organization and collaboration** - tags, topics, related documents, sharing collections with
  role-based permissions.
- **Deployment follow-ups** - an automated integration test against a real S3-compatible store, a
  shared-edge co-hosting layout for running Mnemo alongside another app on one VPS, and a live
  deployed demo.
- **Hardening** - Row-Level Security as a database-level tenancy backstop, streaming upload
  handling, moving refresh tokens out of JSON/localStorage into HttpOnly cookies with CSRF
  protection, and a larger, harder search evaluation set.

## Architecture

A modular monolith - one deployable backend, not microservices:

| Module | Responsibility |
| --- | --- |
| `auth` | registration, login, JWT access tokens, rotating refresh tokens |
| `workspaces` | workspaces, memberships, per-request workspace context |
| `collections` | collection CRUD scoped to a workspace |
| `documents` | upload, validation, deduplication, metadata, status, deletion |
| `ingestion` | extraction, chunking, embedding, leased/fenced job pipeline |
| `search` | keyword, semantic and hybrid retrieval with filters and snippets |

Cross-cutting pieces live in `app/core` (settings, database session, auth/workspace dependencies,
exceptions, security) and `app/workers` (Celery app, tasks, beat schedule). External services sit
behind interfaces in `app/integrations`:

- `EmbeddingProvider` -> `FastEmbedProvider` (local ONNX; tests use a deterministic fake).
- `ObjectStorage` -> `S3ObjectStorage` (boto3, S3-compatible). Tests use an in-memory fake; a live
  MinIO integration run is still on the todo list.

Metadata, chunks and vectors live in Postgres; original files live in object storage.

| Layer | Technology |
| --- | --- |
| Backend | Python 3.12+ / FastAPI / SQLAlchemy 2 / Alembic |
| Data | PostgreSQL 17 + pgvector, Redis (Celery broker) |
| Jobs | Celery, Postgres job ledger |
| Embeddings | fastembed (ONNX), `BAAI/bge-small-en-v1.5` (384 dims) |
| Files | S3-compatible object storage (MinIO locally; an external bucket in production) |
| Frontend | React + TypeScript + Vite + Tailwind, React Router |
| Testing | pytest + HTTPX, Vitest + Testing Library (jsdom), evaluation harness |

Design principles: every knowledge row carries `workspace_id` and is only reachable through the
request's workspace context; background jobs are leased and fenced in Postgres; AI features are
optional enhancements and never required for ingestion, keyword/semantic search, or organization.
Deployment-specific behavior is configured through environment variables, never forked code.

## Repository layout

```
backend/    FastAPI app, workers, Alembic migrations, tests, eval harness, Dockerfile
frontend/   React + TypeScript + Vite vault UI, Dockerfile + Caddyfile.prod
deploy/     backup.sh / restore.sh for the production PostgreSQL database
docs/       learning log, deployment runbook
.github/    CI workflow (backend lint/tests, production image builds)
docker-compose.yml        local Postgres (pgvector), Redis, MinIO
docker-compose.prod.yml   production stack (web/Caddy, api, worker, beat, db, redis)
.env.production.example   production environment template
```

## Quick start (development)

Prerequisites: Python 3.12+, Node.js (recent LTS), Docker with Compose.

### 1. Infrastructure

```bash
docker compose up -d postgres redis minio
```

- Postgres is `pgvector/pgvector:pg17` on `localhost:5432` (user/password/db: `mnemo`/`mnemo`/`mnemo`).
- Redis is on `localhost:6379`.
- MinIO is on `localhost:9000`, console at http://localhost:9001 (`mnemo` / `mnemo-secret`).
  Uploads store originals through the S3-compatible API, so create the bucket named
  `knowledge-vault` in the MinIO console (or set `OBJECT_STORAGE_BUCKET` to an existing bucket)
  before uploading. Note that the S3 adapter has not yet been exercised against MinIO in this
  repository's test suite - tests use an in-memory storage fake.

### 2. Backend

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate          # Windows;  source .venv/bin/activate on Linux/macOS
pip install -e ".[dev]"
alembic upgrade head            # includes CREATE EXTENSION IF NOT EXISTS vector
uvicorn app.main:app --reload   # http://localhost:8000, docs at /docs
```

Defaults in `app/core/config.py` match the Compose stack. Override settings with environment
variables or a `backend/.env` file - see [`.env.example`](.env.example) for the available settings
(`SECRET_KEY`, `DATABASE_URL`, `REDIS_URL`, storage credentials, `EMBEDDING_MODEL`, ...).

### 3. Workers (needed to process uploads)

Uploads are accepted immediately (`202 Accepted`) but stay `pending` until a worker processes the
job; beat dispatches jobs and recovers stale ones.

```bash
cd backend
.venv\Scripts\activate
celery -A app.workers.celery_app worker --pool=solo -l info   # Windows requires --pool=solo
celery -A app.workers.celery_app beat -l info                 # dispatcher/sweeper
```

The first real embedding call downloads the `BAAI/bge-small-en-v1.5` ONNX model from Hugging Face
and caches it locally; after that, embedding runs offline.

### 4. Frontend

```bash
cd frontend
npm install
npm run dev                     # http://localhost:5173, proxies /api to :8000
```

The web app covers the full vault workflow: register/login, workspace switching, collections,
file upload with live processing status, document detail pages, and keyword/semantic/hybrid
search with filters and pagination. The dev server proxies `/api` to `http://localhost:8000`,
so start the backend first (plus worker and beat so uploads finish processing).

## Tests and evaluation

From `backend/` (Windows paths shown; use `python` on Linux/macOS):

```powershell
.\.venv\Scripts\python.exe -m pytest -q
.\.venv\Scripts\python.exe -m ruff check app tests eval
```

Tests expect PostgreSQL on `localhost:5432` with the `mnemo` credentials from Compose (they create
and reset a separate `mnemo_test` database, enable the `vector` extension, and replace embeddings
with a deterministic fake so no model download is needed). CI runs lint and tests against
`pgvector/pgvector:pg17` on every push and pull request.

From `frontend/` (no backend needed; `fetch` is mocked and workspaces/collections are fixtures):

```powershell
npm test          # Vitest + Testing Library in jsdom (36 tests)
npm run build     # tsc --noEmit (covers tests too) + Vite production build
```

Frontend tests cover the vault pages (upload, polling, deletion, duplicate/413 handling, search
modes/filters/pagination), workspace-switch isolation of stale responses, and the snippet
parser/safe `<mark>` rendering.

### Search evaluation

```powershell
.\.venv\Scripts\python.exe -m eval.run_eval
```

This ingests `eval/dataset.json` through the real upload + processing pipeline into a dedicated
`Eval` workspace in your configured dev database, runs each labelled query in keyword, semantic
and hybrid mode, and prints Recall@k, MRR and nDCG@10 per query and in aggregate. It uses the real
embedding model.

The current dataset is deliberately small (8 documents, 10 queries, mostly one relevant document
per query). It is a smoke harness, not a benchmark: semantic and hybrid currently saturate at the
top of the scale and tie, so the results should not be used to claim hybrid search is better than
either alternative. A harder dataset - more documents, vocabulary-sharing distractors, and queries
where exact identifiers matter - is planned. Metric definitions live in `eval/metrics.py` and are
unit-tested.

## Learning log

This project is built with a documented learning loop: every architecture question, decision,
counter-argument, bug and fix is traced in [`docs/learning-log.md`](docs/learning-log.md).

## Status

- **Sprint 1 - foundation: complete.** Auth with rotating refresh tokens, workspaces, collections,
  tenant isolation, tests, CI.
- **Sprint 2 - ingestion and keyword search: complete.** Async leased/fenced pipeline, extractors,
  structure-aware chunking, Postgres full-text search.
- **Sprint 3 - embeddings, semantic/hybrid search, evaluation harness: complete (backend).**
  fastembed provider, pgvector + HNSW, RRF hybrid search, eval metrics + dataset.
- **Vault UI slice: complete.** Protected app shell, collections, upload with live status
  polling, document detail/status, keyword/semantic/hybrid search with filters and pagination,
  viewer read-only mode, session-expiry handling. 36 frontend tests; live browser smoke against
  the dev backend passed (register -> collection -> upload -> beat/worker -> READY via polling ->
  detail -> duplicate 409 link -> keyword/hybrid/semantic search -> filter -> empty state ->
  delete document -> delete collection -> sign out/in). Viewer restrictions, proxy 413 handling
  and pagination are covered by unit tests only so far.
- **Deployment: production stack ready; no live demo yet.** `docker-compose.prod.yml` with Caddy
  automatic HTTPS, backend/frontend Dockerfiles, external S3-compatible storage, backup/restore
  scripts and runbook. Verified end-to-end locally with Docker against a temporary S3-compatible
  mock (upload -> beat -> worker -> READY -> keyword/semantic/hybrid search -> both 413 layers,
  plus backup/restore rehearsal). Not yet deployed to a VPS or run against a real cloud bucket.
- **Next:** AI provider abstraction + RAG answers with backend-validated citations, URL import
  with SSRF protection, quota/rate limiting, then the VPS go-live (shared-edge co-hosting for
  Mnemo + CronPulse).
