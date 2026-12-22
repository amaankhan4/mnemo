import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import NotFoundError
from app.modules.workspaces.models import Workspace, WorkspaceMember, WorkspaceRole
from app.modules.workspaces.schemas import WorkspaceCreate, WorkspaceResponse


def _to_response(workspace: Workspace, role: WorkspaceRole) -> WorkspaceResponse:
    return WorkspaceResponse(
        id=workspace.id,
        name=workspace.name,
        workspace_type=workspace.workspace_type,
        owner_id=workspace.owner_id,
        role=role,
    )


def list_for_user(db: Session, user_id: uuid.UUID) -> list[WorkspaceResponse]:
    rows = db.execute(
        select(Workspace, WorkspaceMember.role)
        .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
        .where(WorkspaceMember.user_id == user_id)
        .order_by(Workspace.created_at)
    ).all()
    return [_to_response(workspace, role) for workspace, role in rows]


def create(db: Session, user_id: uuid.UUID, payload: WorkspaceCreate) -> WorkspaceResponse:
    workspace = Workspace(name=payload.name, owner_id=user_id, workspace_type=payload.workspace_type)
    db.add(workspace)
    db.flush()
    db.add(WorkspaceMember(workspace_id=workspace.id, user_id=user_id, role=WorkspaceRole.OWNER))
    db.commit()
    db.refresh(workspace)
    return _to_response(workspace, WorkspaceRole.OWNER)


def get_for_user(db: Session, user_id: uuid.UUID, workspace_id: uuid.UUID) -> WorkspaceResponse:
    row = db.execute(
        select(Workspace, WorkspaceMember.role)
        .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
        .where(Workspace.id == workspace_id, WorkspaceMember.user_id == user_id)
    ).first()
    if row is None:
        # 404, not 403: never confirm that a workspace you can't see exists.
        raise NotFoundError("WORKSPACE_NOT_FOUND", "The requested workspace was not found.")
    workspace, role = row
    return _to_response(workspace, role)
