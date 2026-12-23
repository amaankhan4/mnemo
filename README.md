# Mnemo

**Save anything. Find everything. Understand your knowledge.**

Mnemo is a multi-tenant personal knowledge vault: store everything you read, write and collect -
PDFs, documents, images, web pages, notes - and find it again with hybrid search, or ask questions
across it with an optional AI assistant that cites its sources.

The name comes from Mnemosyne, the Greek titan of memory.

## What it does

- **Ingestion** - upload files, import URLs, write notes; extraction, OCR, normalization, chunking and indexing run asynchronously.
- **Search** - full-text, semantic (local embeddings) and hybrid ranking, with filters and pagination. Works fully without AI.
- **AI assistant** *(optional)* - cross-document questions with backend-validated citations; bring your own provider (OpenAI, Gemini, Ollama) or use the platform default.
- **Organization** - workspaces, collections, tags, topics, related documents, duplicate detection.
- **Platform** - usage quotas (e.g. 2 free AI questions/day), Redis-backed rate limiting, token/cost tracking, audit logs.
- **Collaboration** - share collections with role-based permissions.

## Architecture

A modular monolith - one deployable backend with six modules, not microservices:

| Module | Responsibility |
| --- | --- |
| Identity | auth, users, memberships, permissions |
| Knowledge | spaces, collections, documents, versions, tags |
| Ingestion | extraction, OCR, normalization, chunking |
| Retrieval | keyword search, vectors, hybrid ranking, filters |
| AI | RAG, provider abstraction, citations, usage |
| Platform | quotas, rate limits, plans, audit, observability |

| Layer | Technology |
| --- | --- |
| Backend | Python 3.12+ / FastAPI / SQLAlchemy 2 / Alembic |
| Data | PostgreSQL 17 + pgvector, Redis |
| Jobs | Celery (Redis broker), Postgres job ledger |
| Files | S3-compatible object storage (MinIO self-hosted) |
| Frontend | React + TypeScript + Vite + Tailwind |
| Testing | Pytest, HTTPX, Locust |

## Cloud and self-hosted

One codebase, two deployment modes: the same Docker images, database schema, API contracts and
application logic run both as a managed cloud service and as a self-hosted stack
(Docker Compose with PostgreSQL, Redis, MinIO and an optional Ollama profile).
Deployment-specific behavior lives in configuration, never in forked code.

## Repository layout

```
backend/    FastAPI app - core, modules (auth, workspaces, collections, ingestion, ...), workers, tests
frontend/   React + TypeScript + Vite
deployment/ Dockerfiles, compose stacks, scripts
docs/       architecture notes and the learning log
```

## Quick start (development)

```bash
# 1. infrastructure
docker compose up -d postgres redis minio

# 2. backend
cd backend
python -m venv .venv
.venv\Scripts\activate          # Windows;  source .venv/bin/activate on Linux/macOS
pip install -e ".[dev]"
alembic upgrade head
uvicorn app.main:app --reload   # docs at http://localhost:8000/docs

# 3. frontend
cd frontend
npm install
npm run dev                    # http://localhost:5173, proxies /api to :8000
```

## Workers (needed to process uploads)

```bash
cd backend
.venv\Scripts\activate
celery -A app.workers.celery_app worker --pool=solo -l info   # Windows requires --pool=solo
celery -A app.workers.celery_app beat -l info                 # dispatcher: enqueues pending jobs, recovers stale ones
```

## Learning log

This project is built with a documented learning loop: every architecture question, decision,
counter-argument, bug and fix is traced in [`docs/learning-log.md`](docs/learning-log.md).

## Status

- Sprint 1 - foundation: **complete** (auth with rotating refresh tokens, workspaces, collections, tenant isolation, tests, CI).
- Sprint 2 - ingestion: in progress.
