import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select

from app.modules.documents.models import Document, DocumentChunk, DocumentStatus, ProcessingJob
from app.modules.ingestion.pipeline import _complete, claim_job, process_document_job, sweep_jobs
from tests.helpers import default_workspace, register, ws_header

TEXT = ("This is a long paragraph about PostgreSQL indexing strategies. " * 30).strip()


def upload(client, tokens, workspace_id, data=TEXT.encode(), filename="notes.txt"):
    response = client.post(
        "/api/v1/documents/upload",
        headers=ws_header(tokens, workspace_id),
        files={"file": (filename, data, "text/plain")},
    )
    assert response.status_code == 202, response.text
    return response.json()


def _session():
    from app.core.database import SessionLocal

    return SessionLocal()


def _set_job(job_id: uuid.UUID, **fields) -> None:
    with _session() as db:
        job = db.get(ProcessingJob, job_id)
        for name, value in fields.items():
            setattr(job, name, value)
        db.commit()


def _job(job_id: uuid.UUID) -> ProcessingJob:
    with _session() as db:
        return db.get(ProcessingJob, job_id)


def _document(document_id: uuid.UUID) -> Document:
    with _session() as db:
        return db.get(Document, document_id)


# --- processing -------------------------------------------------------------


def test_process_text_document_marks_ready(client, storage):
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    body = upload(client, tokens, workspace_id)

    assert process_document_job(uuid.UUID(body["job_id"]), storage=storage) == "done"

    status_body = client.get(
        f"/api/v1/documents/{body['document_id']}/status", headers=ws_header(tokens, workspace_id)
    ).json()
    assert status_body["status"] == "ready"
    assert status_body["job_status"] == "completed"

    with _session() as db:
        chunks = db.scalars(select(DocumentChunk)).all()
        assert len(chunks) >= 1
        assert chunks[0].text


def test_processing_twice_is_idempotent(client, storage):
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    body = upload(client, tokens, workspace_id)

    assert process_document_job(uuid.UUID(body["job_id"]), storage=storage) == "done"
    with _session() as db:
        chunks_after_first = db.scalar(select(func.count()).select_from(DocumentChunk))

    assert process_document_job(uuid.UUID(body["job_id"]), storage=storage) == "skipped"
    with _session() as db:
        assert db.scalar(select(func.count()).select_from(DocumentChunk)) == chunks_after_first


def test_failed_extraction_schedules_retry(client, storage):
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    body = upload(client, tokens, workspace_id, data=b"PK\x03\x04 not really a docx", filename="broken.docx")

    assert process_document_job(uuid.UUID(body["job_id"]), storage=storage) == "failed"

    status_body = client.get(
        f"/api/v1/documents/{body['document_id']}/status", headers=ws_header(tokens, workspace_id)
    ).json()
    assert status_body["status"] == "retry_pending"
    assert status_body["attempts"] == 1
    assert status_body["error_message"]


def test_failure_becomes_final_after_max_attempts(client, storage):
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    body = upload(client, tokens, workspace_id, data=b"PK\x03\x04 not really a docx", filename="broken.docx")
    _set_job(uuid.UUID(body["job_id"]), max_attempts=1)

    assert process_document_job(uuid.UUID(body["job_id"]), storage=storage) == "failed"

    job = _job(uuid.UUID(body["job_id"]))
    assert job.status == "failed"
    assert _document(uuid.UUID(body["document_id"])).status == DocumentStatus.FAILED


def test_chunks_are_embedded_with_model_recorded(client, storage, fake_embedder):
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    body = upload(client, tokens, workspace_id)

    assert process_document_job(uuid.UUID(body["job_id"]), storage=storage) == "done"

    with _session() as db:
        chunk = db.scalars(select(DocumentChunk)).first()
        assert chunk.embedding is not None
        assert len(chunk.embedding) == fake_embedder.dimensions
        assert chunk.embedding_model == fake_embedder.model


def test_embedding_failure_does_not_fail_ingestion(client, storage):
    class BrokenEmbedder:
        model = "broken"
        dimensions = 384

        def embed_passages(self, texts):
            raise RuntimeError("model exploded")

        def embed_query(self, text):
            raise RuntimeError("model exploded")

    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    body = upload(client, tokens, workspace_id)

    assert process_document_job(uuid.UUID(body["job_id"]), storage=storage, embedder=BrokenEmbedder()) == "done"

    assert _document(uuid.UUID(body["document_id"])).status == DocumentStatus.READY
    with _session() as db:
        chunk = db.scalars(select(DocumentChunk)).first()
        assert chunk.embedding is None  # keyword search still works


# --- lease / fencing --------------------------------------------------------


def test_claim_job_refuses_a_job_already_processing(client, storage):
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    job_id = uuid.UUID(upload(client, tokens, workspace_id)["job_id"])

    with _session() as db:
        assert claim_job(db, job_id) is not None
    with _session() as db:
        assert claim_job(db, job_id) is None  # lease is held


def test_stale_attempt_cannot_write(client, storage):
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    job_id = uuid.UUID(upload(client, tokens, workspace_id)["job_id"])

    with _session() as db:
        stale = claim_job(db, job_id)
        assert stale is not None and stale.attempt == 1
        # A sweeper expires the lease and a newer worker takes over.
        job = db.get(ProcessingJob, job_id)
        job.status = "retry_pending"
        db.commit()
        newer = claim_job(db, job_id)
        assert newer is not None and newer.attempt == 2

        # The stale worker (attempt 1) tries to write results - fencing rejects it.
        assert _complete(db, stale, [], [], None) is False
        assert db.scalars(select(DocumentChunk)).all() == []


# --- sweeper / recovery -----------------------------------------------------


def test_sweeper_dispatches_pending_jobs(client):
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    body = upload(client, tokens, workspace_id)

    job_ids = sweep_jobs()
    assert uuid.UUID(body["job_id"]) in job_ids, f"pending job was not dispatched; got {job_ids}"


def test_sweeper_requeues_expired_lease(client, storage):
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    body = upload(client, tokens, workspace_id)

    _set_job(
        uuid.UUID(body["job_id"]),
        status="processing",
        attempts=1,
        lease_expires_at=datetime.now(UTC) - timedelta(minutes=1),
    )

    job_ids = sweep_jobs()
    assert uuid.UUID(body["job_id"]) in job_ids, (
        f"expired lease was not requeued for dispatch; sweeper returned {job_ids}"
    )

    job = _job(uuid.UUID(body["job_id"]))
    assert job.status == "retry_pending"
    assert _document(uuid.UUID(body["document_id"])).status == DocumentStatus.RETRY_PENDING

    # The requeued job can then be processed for real.
    assert process_document_job(uuid.UUID(body["job_id"]), storage=storage) == "done"


def test_sweeper_ignores_active_lease(client):
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    body = upload(client, tokens, workspace_id)

    _set_job(
        uuid.UUID(body["job_id"]),
        status="processing",
        attempts=1,
        lease_expires_at=datetime.now(UTC) + timedelta(minutes=5),
    )

    assert uuid.UUID(body["job_id"]) not in sweep_jobs()
    assert _job(uuid.UUID(body["job_id"])).status == "processing"


def test_sweeper_fails_job_after_max_attempts(client):
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    body = upload(client, tokens, workspace_id)
    job_id = uuid.UUID(body["job_id"])
    _set_job(
        job_id,
        status="processing",
        attempts=3,
        max_attempts=3,
        lease_expires_at=datetime.now(UTC) - timedelta(minutes=1),
    )

    assert job_id not in sweep_jobs()

    job = _job(job_id)
    assert job.status == "failed"
    assert job.error_message
    assert _document(uuid.UUID(body["document_id"])).status == DocumentStatus.FAILED
