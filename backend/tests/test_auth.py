def register(client, email="ama@example.com", password="password123", display_name="Amaan"):
    response = client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": password, "display_name": display_name},
    )
    assert response.status_code == 201, response.text
    return response.json()


def auth_header(tokens: dict) -> dict:
    return {"Authorization": f"Bearer {tokens['access_token']}"}


def test_register_login_me(client):
    tokens = register(client)
    assert tokens["token_type"] == "bearer"
    assert tokens["user"]["email"] == "ama@example.com"

    me = client.get("/api/v1/auth/me", headers=auth_header(tokens))
    assert me.status_code == 200
    assert me.json()["display_name"] == "Amaan"

    login = client.post("/api/v1/auth/login", json={"email": "ama@example.com", "password": "password123"})
    assert login.status_code == 200
    assert login.json()["user"]["id"] == tokens["user"]["id"]


def test_register_duplicate_email(client):
    register(client)
    response = client.post(
        "/api/v1/auth/register",
        json={"email": "ama@example.com", "password": "password123", "display_name": "Other"},
    )
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "EMAIL_ALREADY_REGISTERED"
    assert response.json()["error"]["request_id"]


def test_login_bad_password(client):
    register(client)
    response = client.post("/api/v1/auth/login", json={"email": "ama@example.com", "password": "wrong-password"})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "INVALID_CREDENTIALS"


def test_me_requires_token(client):
    assert client.get("/api/v1/auth/me").status_code == 401
    assert client.get("/api/v1/auth/me", headers={"Authorization": "Bearer garbage"}).status_code == 401


def test_refresh_rotation_and_reuse_detection(client):
    tokens = register(client)

    first = client.post("/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert first.status_code == 200, first.text
    rotated = first.json()
    assert rotated["refresh_token"] != tokens["refresh_token"]

    # Reusing the old token is detected: whole family is revoked.
    reuse = client.post("/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert reuse.status_code == 401
    assert reuse.json()["error"]["code"] == "REFRESH_TOKEN_REUSED"

    # ... so the rotated token is dead too.
    dead = client.post("/api/v1/auth/refresh", json={"refresh_token": rotated["refresh_token"]})
    assert dead.status_code == 401


def test_logout_revokes_family(client):
    tokens = register(client)
    assert client.post("/api/v1/auth/logout", json={"refresh_token": tokens["refresh_token"]}).status_code == 204
    response = client.post("/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert response.status_code == 401
