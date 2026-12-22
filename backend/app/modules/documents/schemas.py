import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict

from app.modules.documents.models import DocumentStatus


class DocumentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    workspace_id: uuid.UUID
    collection_id: uuid.UUID | None
    title: str
    source_type: str
    mime_type: str
    file_size: int
    status: DocumentStatus
    created_at: datetime


class DocumentStatusResponse(BaseModel):
    document_id: uuid.UUID
    job_id: uuid.UUID | None
    status: DocumentStatus
    job_status: str | None
    attempts: int | None
    error_message: str | None


class UploadResponse(BaseModel):
    document_id: uuid.UUID
    job_id: uuid.UUID
    status: str
    message: str
