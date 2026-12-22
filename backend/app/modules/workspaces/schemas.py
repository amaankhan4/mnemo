import uuid

from pydantic import BaseModel, Field

from app.modules.workspaces.models import WorkspaceRole


class WorkspaceCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    workspace_type: str = Field(default="team", pattern="^(personal|team)$")


class WorkspaceResponse(BaseModel):
    id: uuid.UUID
    name: str
    workspace_type: str
    owner_id: uuid.UUID
    role: WorkspaceRole
