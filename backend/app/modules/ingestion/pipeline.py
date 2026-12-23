"""Document processing pipeline.

Design:
- Postgres is the job ledger; the broker is only transport.
- A worker claims a job with a lease (attempts += 1). A sweeper requeues expired leases.
- The attempt number is a fencing token: a stale worker's write is rejected.
- Extraction runs outside any DB transaction; the write is one short transaction at the end.
"""

import logging
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import SessionLocal
from app.integrations.embeddings import EmbeddingProvider, get_embedding_provider
from app.integrations.storage import ObjectStorage, get_storage
from app.modules.documents.models import Document, DocumentChunk, DocumentStatus, ProcessingJob
from app.modules.ingestion.chunking import Chunk, chunk_pages
from app.modules.ingestion.extractors import ExtractionError, extract_document

logger = logging.getLogger(__name__)


def _utcnow() -> datetime:
    return datetime.now(UTC)


@dataclass(frozen=True)
class ClaimedJob:
    job_id: uuid.UUID
    document_id: uuid.UUID
    attempt: int


def claim_job(db: Session, job_id: uuid.UUID) -> ClaimedJob | None:
    """Atomically take ownership of a pending job. Returns None if another worker holds it."""
    job = db.scalar(
        select(ProcessingJob)
        .where(ProcessingJob.id == job_id, ProcessingJob.status.in_(["pending", "retry_pending"]))
        .with_for_update(skip_locked=True)
    )
    if job is None:
        return None
    job.status = "processing"
    job.attempts += 1
    job.lease_expires_at = _utcnow() + timedelta(minutes=get_settings().job_lease_minutes)
    document = db.get(Document, job.document_id)
    document.status = DocumentStatus.PROCESSING
    db.commit()
    return ClaimedJob(job_id=job.id, document_id=job.document_id, attempt=job.attempts)


def _complete(
    db: Session,
    claimed: ClaimedJob,
    chunks: list[Chunk],
    embeddings: list[list[float] | None],
    embedding_model: str | None,
) -> bool:
    job = db.scalar(select(ProcessingJob).where(ProcessingJob.id == claimed.job_id).with_for_update())
    if job is None or job.attempts != claimed.attempt or job.status != "processing":
        db.rollback()
        return False  # fencing: a newer attempt owns this job
    # Idempotent replace in one transaction (retries overwrite, never duplicate).
    db.execute(delete(DocumentChunk).where(DocumentChunk.document_id == claimed.document_id))
    db.add_all(
        [
            DocumentChunk(
                document_id=claimed.document_id,
                chunk_index=index,
                text=chunk.text,
                page_start=chunk.page_start,
                page_end=chunk.page_end,
                char_start=chunk.char_start,
                char_end=chunk.char_end,
                embedding=embeddings[index],
                embedding_model=embedding_model,
            )
            for index, chunk in enumerate(chunks)
        ]
    )
    document = db.get(Document, claimed.document_id)
    document.status = DocumentStatus.READY
    job.status = "completed"
    job.lease_expires_at = None
    db.commit()
    return True


def _mark_failure(db: Session, claimed: ClaimedJob, error: str) -> None:
    db.rollback()
    job = db.scalar(select(ProcessingJob).where(ProcessingJob.id == claimed.job_id).with_for_update())
    if job is None or job.attempts != claimed.attempt:
        return
    job.error_message = error[:2000]
    job.lease_expires_at = None
    document = db.get(Document, claimed.document_id)
    if job.attempts >= job.max_attempts:
        job.status = "failed"
        document.status = DocumentStatus.FAILED
    else:
        job.status = "retry_pending"
        document.status = DocumentStatus.RETRY_PENDING
    db.commit()


def _embed_chunks(
    chunks: list[Chunk], embedder: EmbeddingProvider | None
) -> tuple[list[list[float] | None], str | None]:
    """Embeddings are an enhancement: if they fail, chunks stay keyword-searchable and
    the document still becomes READY."""
    try:
        provider = embedder or get_embedding_provider()
        vectors = provider.embed_passages([chunk.text for chunk in chunks])
        return list(vectors), provider.model
    except Exception:
        logger.exception("Embedding failed - indexing chunks without vectors")
        return [None] * len(chunks), None


def process_document_job(
    job_id: uuid.UUID,
    storage: ObjectStorage | None = None,
    embedder: EmbeddingProvider | None = None,
) -> str:
    storage = storage or get_storage()
    with SessionLocal() as db:
        claimed = claim_job(db, job_id)
        if claimed is None:
            return "skipped"
        try:
            document = db.get(Document, claimed.document_id)
            data = storage.get(document.storage_key)
            pages = extract_document(data, document.source_type)
            chunks = chunk_pages(pages)
            embeddings, embedding_model = _embed_chunks(chunks, embedder)
            return "done" if _complete(db, claimed, chunks, embeddings, embedding_model) else "stale"
        except ExtractionError as exc:
            _mark_failure(db, claimed, str(exc))
            return "failed"
        except Exception as exc:
            logger.exception("Unexpected failure processing job %s", job_id)
            _mark_failure(db, claimed, f"{type(exc).__name__}: {exc}")
            return "failed"


def sweep_jobs() -> list[uuid.UUID]:
    """Recover abandoned work and return the job ids that should be dispatched."""
    to_dispatch: list[uuid.UUID] = []
    with SessionLocal() as db:
        expired = list(
            db.scalars(
                select(ProcessingJob)
                .where(ProcessingJob.status == "processing", ProcessingJob.lease_expires_at < _utcnow())
                .with_for_update(skip_locked=True)
            )
        )
        for job in expired:
            document = db.get(Document, job.document_id)
            job.lease_expires_at = None
            if job.attempts >= job.max_attempts:
                job.status = "failed"
                job.error_message = job.error_message or "Lease expired - worker presumed dead."
                document.status = DocumentStatus.FAILED
            else:
                job.status = "retry_pending"
                document.status = DocumentStatus.RETRY_PENDING
        db.flush()
        to_dispatch = list(
            db.scalars(
                select(ProcessingJob.id).where(ProcessingJob.status.in_(["pending", "retry_pending"]))
            )
        )
        db.commit()
    return to_dispatch
