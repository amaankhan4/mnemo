# Mnemo

**Save anything. Find everything. Understand your knowledge.**

A multi-tenant personal knowledge vault: document ingestion, hybrid search, optional LLM-powered
assistance with citations. One codebase, deployable both managed (cloud) and self-hosted.

## Stack

- Backend: Python 3.12+ / FastAPI / SQLAlchemy 2 / Alembic
- Data: PostgreSQL 17 + pgvector, Redis, S3-compatible storage (MinIO)
- Workers: Celery (later milestone)
- Frontend: React + TypeScript + Vite + Tailwind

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
uvicorn app.main:app --reload
```

API docs at http://localhost:8000/docs. Health check: `GET /health`.

## Working style

This project is built with a documented learning loop - see `docs/learning-log.md`
for every architecture question, decision, counter-argument and bug.

## Status

Sprint 1 (foundation): in progress.
