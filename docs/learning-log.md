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
