import hashlib
import uuid

from fastapi import UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.deps import WorkspaceContext, require_role
from app.core.exceptions import ApiError, BadRequestError, ConflictError, NotFoundError
from app.integrations.storage import ObjectStorage
from app.modules.collections.models import Collection
from app.modules.documents.models import Document, DocumentStatus, ProcessingJob
from app.modules.documents.schemas import DocumentStatusResponse
from app.modules.ingestion.file_detection import detect_file_type
from app.modules.workspaces.models import WorkspaceRole

_SNIFF_BYTES = 4096


def _get_in_workspace(db: Session, context: WorkspaceContext, document_id: uuid.UUID) -> Document:
    """Every read of a document by id goes through here - tenant filter lives in one place."""
    document = db.scalar(
        select(Document).where(
            Document.id == document_id,
            Document.workspace_id == context.workspace_id,
        )
    )
    if document is None:
        raise NotFoundError("DOCUMENT_NOT_FOUND", "The requested document was not found.")
    return document


def list_documents(
    db: Session, context: WorkspaceContext, collection_id: uuid.UUID | None = None
) -> list[Document]:
    statement = select(Document).where(Document.workspace_id == context.workspace_id)
    if collection_id is not None:
        statement = statement.where(Document.collection_id == collection_id)
    return list(db.scalars(statement.order_by(Document.created_at.desc())))


def get_document(db: Session, context: WorkspaceContext, document_id: uuid.UUID) -> Document:
    return _get_in_workspace(db, context, document_id)


def get_document_status(
    db: Session, context: WorkspaceContext, document_id: uuid.UUID
) -> DocumentStatusResponse:
    document = _get_in_workspace(db, context, document_id)
    job = db.scalar(
        select(ProcessingJob)
        .where(ProcessingJob.document_id == document.id)
        .order_by(ProcessingJob.created_at.desc())
        .limit(1)
    )
    return DocumentStatusResponse(
        document_id=document.id,
        job_id=job.id if job else None,
        status=document.status,
        job_status=job.status if job else None,
        attempts=job.attempts if job else None,
        error_message=job.error_message if job else None,
    )


def upload_document(
    db: Session,
    context: WorkspaceContext,
    storage: ObjectStorage,
    file: UploadFile,
    collection_id: uuid.UUID | None = None,
) -> tuple[Document, ProcessingJob]:
    require_role(context, WorkspaceRole.MEMBER)
    settings = get_settings()

    if collection_id is not None:
        collection = db.scalar(
            select(Collection.id).where(
                Collection.id == collection_id, Collection.workspace_id == context.workspace_id
            )
        )
        if collection is None:
            raise NotFoundError("COLLECTION_NOT_FOUND", "The requested collection was not found.")

    # v1 reads with a hard cap; the streaming path (hash + sniff + size while streaming) is the next step.
    data = file.file.read(settings.max_upload_bytes + 1)
    if len(data) > settings.max_upload_bytes:
        raise ApiError(413, "FILE_TOO_LARGE", f"Files are limited to {settings.max_upload_mb} MB.")
    if not data:
        raise BadRequestError("EMPTY_FILE", "The uploaded file is empty.")

    detected = detect_file_type(data[:_SNIFF_BYTES])
    if detected is None:
        raise ApiError(415, "UNSUPPORTED_FILE_TYPE", "This file type is not supported.")

    content_hash = hashlib.sha256(data).hexdigest()
    existing = db.scalar(
        select(Document).where(
            Document.workspace_id == context.workspace_id,
            Document.content_hash == content_hash,
        )
    )
    if existing is not None:
        raise ConflictError(
            "DUPLICATE_DOCUMENT",
            "This file already exists in the workspace.",
            {"existing_document_id": str(existing.id)},
        )

    document_id = uuid.uuid4()
    storage_key = (
        f"workspaces/{context.workspace_id}/documents/{document_id}/{uuid.uuid4().hex}{detected.extension}"
    )
    storage.put(storage_key, data, detected.mime_type)

    document = Document(
        id=document_id,
        workspace_id=context.workspace_id,
        collection_id=collection_id,
        title=(file.filename or f"Untitled{detected.extension}")[:255],
        source_type=detected.source_type,
        mime_type=detected.mime_type,
        file_size=len(data),
        content_hash=content_hash,
        storage_key=storage_key,
        status=DocumentStatus.PENDING,
        created_by=context.user_id,
    )
    db.add(document)
    db.flush()
    job = ProcessingJob(document_id=document.id)
    db.add(job)
    db.commit()
    db.refresh(document)
    db.refresh(job)
    return document, job


def delete_document(
    db: Session, context: WorkspaceContext, storage: ObjectStorage, document_id: uuid.UUID
) -> None:
    require_role(context, WorkspaceRole.MEMBER)
    document = _get_in_workspace(db, context, document_id)
    storage_key = document.storage_key
    db.delete(document)
    db.commit()
    # Best effort after the commit: a failure leaves an orphan object, never a dangling row.
    storage.delete(storage_key)
