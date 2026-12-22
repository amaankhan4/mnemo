import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.deps import WorkspaceContext, require_role
from app.core.exceptions import BadRequestError, NotFoundError
from app.modules.collections.models import Collection
from app.modules.collections.schemas import CollectionCreate, CollectionUpdate
from app.modules.workspaces.models import WorkspaceRole


def _get_in_workspace(db: Session, context: WorkspaceContext, collection_id: uuid.UUID) -> Collection:
    """Tenant scoping lives here: a collection outside the context's workspace is indistinguishable from missing."""
    collection = db.scalar(
        select(Collection).where(
            Collection.id == collection_id,
            Collection.workspace_id == context.workspace_id,
        )
    )
    if collection is None:
        raise NotFoundError("COLLECTION_NOT_FOUND", "The requested collection was not found.")
    return collection


def _ensure_no_cycle(db: Session, collection_id: uuid.UUID, new_parent_id: uuid.UUID) -> None:
    current: uuid.UUID | None = new_parent_id
    seen: set[uuid.UUID] = set()
    while current is not None and current not in seen:
        if current == collection_id:
            raise BadRequestError("INVALID_PARENT", "This change would create a cycle in the collection tree.")
        seen.add(current)
        parent = db.get(Collection, current)
        current = parent.parent_id if parent else None


def list_collections(db: Session, context: WorkspaceContext) -> list[Collection]:
    return list(
        db.scalars(
            select(Collection)
            .where(Collection.workspace_id == context.workspace_id)
            .order_by(Collection.name)
        )
    )


def create_collection(db: Session, context: WorkspaceContext, payload: CollectionCreate) -> Collection:
    require_role(context, WorkspaceRole.MEMBER)
    if payload.parent_id is not None:
        _get_in_workspace(db, context, payload.parent_id)
    collection = Collection(
        workspace_id=context.workspace_id,
        name=payload.name,
        description=payload.description,
        parent_id=payload.parent_id,
    )
    db.add(collection)
    db.commit()
    db.refresh(collection)
    return collection


def update_collection(
    db: Session, context: WorkspaceContext, collection_id: uuid.UUID, payload: CollectionUpdate
) -> Collection:
    require_role(context, WorkspaceRole.MEMBER)
    collection = _get_in_workspace(db, context, collection_id)
    updates = payload.model_dump(exclude_unset=True)
    if updates.get("parent_id") is not None:
        _get_in_workspace(db, context, updates["parent_id"])
        _ensure_no_cycle(db, collection.id, updates["parent_id"])
    for field, value in updates.items():
        setattr(collection, field, value)
    db.commit()
    db.refresh(collection)
    return collection


def delete_collection(db: Session, context: WorkspaceContext, collection_id: uuid.UUID) -> None:
    require_role(context, WorkspaceRole.MEMBER)
    collection = _get_in_workspace(db, context, collection_id)
    db.delete(collection)
    db.commit()
