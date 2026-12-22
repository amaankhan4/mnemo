from app.modules.workspaces.models import WorkspaceRole
from tests.helpers import add_member, default_workspace, register, ws_header


def test_collection_crud(client):
    tokens = register(client)
    ws = default_workspace(client, tokens)

    parent = client.post("/api/v1/collections", json={"name": "Research"}, headers=ws_header(tokens, ws))
    assert parent.status_code == 201, parent.text
    parent_id = parent.json()["id"]

    child = client.post(
        "/api/v1/collections", json={"name": "Papers", "parent_id": parent_id}, headers=ws_header(tokens, ws)
    )
    assert child.status_code == 201, child.text
    child_id = child.json()["id"]

    updated = client.patch(
        f"/api/v1/collections/{child_id}", json={"name": "Papers 2024"}, headers=ws_header(tokens, ws)
    )
    assert updated.status_code == 200
    assert updated.json()["name"] == "Papers 2024"

    assert len(client.get("/api/v1/collections", headers=ws_header(tokens, ws)).json()) == 2

    # deleting the parent cascades to the child in the database
    assert client.delete(f"/api/v1/collections/{parent_id}", headers=ws_header(tokens, ws)).status_code == 204
    assert client.get("/api/v1/collections", headers=ws_header(tokens, ws)).json() == []


def test_cycle_rejected(client):
    tokens = register(client)
    ws = default_workspace(client, tokens)
    a = client.post("/api/v1/collections", json={"name": "A"}, headers=ws_header(tokens, ws)).json()
    b = client.post(
        "/api/v1/collections", json={"name": "B", "parent_id": a["id"]}, headers=ws_header(tokens, ws)
    ).json()
    response = client.patch(
        f"/api/v1/collections/{a['id']}", json={"parent_id": b["id"]}, headers=ws_header(tokens, ws)
    )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "INVALID_PARENT"


def test_viewer_cannot_write(client):
    a = register(client, email="a@example.com")
    b = register(client, email="b@example.com")
    ws_a = default_workspace(client, a)
    add_member(ws_a, b["user"]["id"], WorkspaceRole.VIEWER)

    assert client.get("/api/v1/collections", headers=ws_header(b, ws_a)).status_code == 200
    response = client.post("/api/v1/collections", json={"name": "Nope"}, headers=ws_header(b, ws_a))
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "INSUFFICIENT_ROLE"
