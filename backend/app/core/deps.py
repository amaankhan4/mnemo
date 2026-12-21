import uuid
from dataclasses import dataclass

from fastapi import Depends, Header
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.exceptions import BadRequestError, ForbiddenError, UnauthorizedError
from app.core.security import decode_access_token
from app.modules.auth.models import User
from app.modules.workspaces.models import ROLE_LEVEL, WorkspaceMember, WorkspaceRole

_bearer = HTTPBearer(auto_error=False)


def get_current_user(
    db: Session = Depends(get_db),
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
) -> User:
    if credentials is None:
        raise UnauthorizedError()
    try:
        user_id = decode_access_token(credentials.credentials)
    except Exception:
        raise UnauthorizedError("INVALID_TOKEN", "The access token is invalid or expired.") from None
    user = db.get(User, user_id)
    if user is None or user.status != "active":
        raise UnauthorizedError("INVALID_TOKEN", "The access token is invalid or expired.")
    return user


@dataclass(frozen=True)
class WorkspaceContext:
    workspace_id: uuid.UUID
    user_id: uuid.UUID
    role: WorkspaceRole


def get_workspace_context(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    x_workspace_id: uuid.UUID | None = Header(default=None),
) -> WorkspaceContext:
    if x_workspace_id is None:
        raise BadRequestError("WORKSPACE_HEADER_REQUIRED", "The X-Workspace-Id header is required.")
    membership = db.get(WorkspaceMember, (x_workspace_id, user.id))
    if membership is None:
        raise ForbiddenError("WORKSPACE_ACCESS_DENIED", "You are not a member of this workspace.")
    return WorkspaceContext(workspace_id=x_workspace_id, user_id=user.id, role=membership.role)


def require_role(context: WorkspaceContext, minimum: WorkspaceRole) -> None:
    if ROLE_LEVEL[context.role] < ROLE_LEVEL[minimum]:
        raise ForbiddenError("INSUFFICIENT_ROLE", f"This action requires the '{minimum.value}' role or higher.")
