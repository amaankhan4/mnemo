import uuid

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import WorkspaceContext, get_workspace_context
from app.integrations.storage import ObjectStorage, get_storage
from app.modules.documents import service
from app.modules.documents.models import Document
from app.modules.documents.schemas import (
    DocumentResponse,
    DocumentStatusResponse,
    UploadResponse,
)

router = APIRouter()


@router.post("/upload", response_model=UploadResponse, status_code=status.HTTP_202_ACCEPTED)
def upload_document(
    file: UploadFile = File(...),
    collection_id: uuid.UUID | None = Form(default=None),
    context: WorkspaceContext = Depends(get_workspace_context),
    db: Session = Depends(get_db),
    storage: ObjectStorage = Depends(get_storage),
) -> UploadResponse:
    document, job = service.upload_document(db, context, storage, file, collection_id)
    return UploadResponse(
        document_id=document.id,
        job_id=job.id,
        status="pending",
        message="Document accepted for processing.",
    )


@router.get("", response_model=list[DocumentResponse])
def list_documents(
    collection_id: uuid.UUID | None = Query(default=None),
    context: WorkspaceContext = Depends(get_workspace_context),
    db: Session = Depends(get_db),
) -> list[Document]:
    return service.list_documents(db, context, collection_id)


@router.get("/{document_id}", response_model=DocumentResponse)
def get_document(
    document_id: uuid.UUID,
    context: WorkspaceContext = Depends(get_workspace_context),
    db: Session = Depends(get_db),
) -> Document:
    return service.get_document(db, context, document_id)


@router.get("/{document_id}/status", response_model=DocumentStatusResponse)
def get_document_status(
    document_id: uuid.UUID,
    context: WorkspaceContext = Depends(get_workspace_context),
    db: Session = Depends(get_db),
) -> DocumentStatusResponse:
    return service.get_document_status(db, context, document_id)


@router.delete("/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_document(
    document_id: uuid.UUID,
    context: WorkspaceContext = Depends(get_workspace_context),
    db: Session = Depends(get_db),
    storage: ObjectStorage = Depends(get_storage),
) -> None:
    service.delete_document(db, context, storage, document_id)
