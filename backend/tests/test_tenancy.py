from tests.helpers import auth_header, default_workspace, register, ws_header


def test_workspace_header_required(client):
    tokens = register(client)
    response = client.get("/api/v1/collections", headers=auth_header(tokens))
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "WORKSPACE_HEADER_REQUIRED"


def test_non_member_cannot_use_workspace_header(client):
    a = register(client, email="a@example.com")
    b = register(client, email="b@example.com")
    ws_a = default_workspace(client, a)
    response = client.get("/api/v1/collections", headers=ws_header(b, ws_a))
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "WORKSPACE_ACCESS_DENIED"


def test_cross_tenant_collection_access(client):
    a = register(client, email="a@example.com")
    b = register(client, email="b@example.com")
    ws_a = default_workspace(client, a)
    ws_b = default_workspace(client, b)

    secret = client.post("/api/v1/collections", json={"name": "Secret"}, headers=ws_header(a, ws_a)).json()

    # B's own workspace shows nothing of A's data
    assert client.get("/api/v1/collections", headers=ws_header(b, ws_b)).json() == []

    # Even knowing the UUID, B cannot update or delete A's collection
    patch = client.patch(
        f"/api/v1/collections/{secret['id']}", json={"name": "Hacked"}, headers=ws_header(b, ws_b)
    )
    assert patch.status_code == 404
    assert client.delete(f"/api/v1/collections/{secret['id']}", headers=ws_header(b, ws_b)).status_code == 404

    # A still sees it, untouched
    assert client.get("/api/v1/collections", headers=ws_header(a, ws_a)).json()[0]["name"] == "Secret"
