import uuid

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import WorkspaceContext, get_workspace_context
from app.modules.collections import service
from app.modules.collections.models import Collection
from app.modules.collections.schemas import CollectionCreate, CollectionResponse, CollectionUpdate

router = APIRouter()


@router.get("", response_model=list[CollectionResponse])
def list_collections(
    context: WorkspaceContext = Depends(get_workspace_context),
    db: Session = Depends(get_db),
) -> list[Collection]:
    return service.list_collections(db, context)


@router.post("", response_model=CollectionResponse, status_code=status.HTTP_201_CREATED)
def create_collection(
    payload: CollectionCreate,
    context: WorkspaceContext = Depends(get_workspace_context),
    db: Session = Depends(get_db),
) -> Collection:
    return service.create_collection(db, context, payload)


@router.patch("/{collection_id}", response_model=CollectionResponse)
def update_collection(
    collection_id: uuid.UUID,
    payload: CollectionUpdate,
    context: WorkspaceContext = Depends(get_workspace_context),
    db: Session = Depends(get_db),
) -> Collection:
    return service.update_collection(db, context, collection_id, payload)


@router.delete("/{collection_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_collection(
    collection_id: uuid.UUID,
    context: WorkspaceContext = Depends(get_workspace_context),
    db: Session = Depends(get_db),
) -> None:
    service.delete_collection(db, context, collection_id)
