from tests.helpers import auth_header, register


def test_register_creates_personal_workspace(client):
    tokens = register(client)
    response = client.get("/api/v1/workspaces", headers=auth_header(tokens))
    assert response.status_code == 200
    workspaces = response.json()
    assert len(workspaces) == 1
    assert workspaces[0]["role"] == "owner"
    assert workspaces[0]["workspace_type"] == "personal"


def test_create_workspace(client):
    tokens = register(client)
    response = client.post("/api/v1/workspaces", json={"name": "Acme Corp"}, headers=auth_header(tokens))
    assert response.status_code == 201
    assert response.json()["role"] == "owner"
    listed = client.get("/api/v1/workspaces", headers=auth_header(tokens)).json()
    assert len(listed) == 2


def test_workspace_detail_hides_foreign_workspace(client):
    a = register(client, email="a@example.com")
    b = register(client, email="b@example.com")
    ws_a = client.get("/api/v1/workspaces", headers=auth_header(a)).json()[0]["id"]
    response = client.get(f"/api/v1/workspaces/{ws_a}", headers=auth_header(b))
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "WORKSPACE_NOT_FOUND"
