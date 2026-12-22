import uuid


def register(
    client,
    email: str = "ama@example.com",
    password: str = "password123",
    display_name: str = "Amaan",
) -> dict:
    response = client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": password, "display_name": display_name},
    )
    assert response.status_code == 201, response.text
    return response.json()


def auth_header(tokens: dict) -> dict:
    return {"Authorization": f"Bearer {tokens['access_token']}"}


def ws_header(tokens: dict, workspace_id: str) -> dict:
    return {**auth_header(tokens), "X-Workspace-Id": workspace_id}


def default_workspace(client, tokens: dict) -> str:
    response = client.get("/api/v1/workspaces", headers=auth_header(tokens))
    assert response.status_code == 200, response.text
    return response.json()[0]["id"]


def add_member(workspace_id: str, user_id: str, role) -> None:
    """Direct DB insert - for setting up roles the API doesn't expose yet (sharing milestone comes later)."""
    from app.core.database import SessionLocal
    from app.modules.workspaces.models import WorkspaceMember

    with SessionLocal() as db:
        db.add(WorkspaceMember(workspace_id=uuid.UUID(workspace_id), user_id=uuid.UUID(user_id), role=role))
        db.commit()
