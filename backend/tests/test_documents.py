from app.modules.workspaces.models import WorkspaceRole
from tests.helpers import add_member, default_workspace, register, ws_header

PDF_BYTES = b"%PDF-1.4 fake pdf content"


def upload(client, tokens, workspace_id, data=PDF_BYTES, filename="paper.pdf"):
    return client.post(
        "/api/v1/documents/upload",
        headers=ws_header(tokens, workspace_id),
        files={"file": (filename, data, "application/pdf")},
    )


def test_upload_accepted_and_listed(client, storage):
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)

    response = upload(client, tokens, workspace_id)
    assert response.status_code == 202, response.text
    body = response.json()
    assert body["status"] == "pending"
    assert len(storage.objects) == 1  # bytes went to object storage

    listed = client.get("/api/v1/documents", headers=ws_header(tokens, workspace_id)).json()
    assert len(listed) == 1
    assert listed[0]["id"] == body["document_id"]

    status_response = client.get(
        f"/api/v1/documents/{body['document_id']}/status", headers=ws_header(tokens, workspace_id)
    )
    assert status_response.status_code == 200
    assert status_response.json()["job_status"] == "pending"


def test_upload_rejects_content_that_is_not_the_declared_type(client):
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    response = upload(client, tokens, workspace_id, data=b"\x00\x01binary garbage", filename="fake.pdf")
    assert response.status_code == 415
    assert response.json()["error"]["code"] == "UNSUPPORTED_FILE_TYPE"


def test_upload_rejects_oversize(client, monkeypatch):
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "max_upload_mb", 0)
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    response = upload(client, tokens, workspace_id)
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "FILE_TOO_LARGE"


def test_duplicate_upload_conflicts(client):
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    first = upload(client, tokens, workspace_id).json()

    second = upload(client, tokens, workspace_id)
    assert second.status_code == 409
    assert second.json()["error"]["code"] == "DUPLICATE_DOCUMENT"
    assert second.json()["error"]["details"]["existing_document_id"] == first["document_id"]


def test_upload_requires_membership(client):
    a = register(client, email="a@example.com")
    b = register(client, email="b@example.com")
    ws_a = default_workspace(client, a)
    assert upload(client, b, ws_a).status_code == 403


def test_viewer_cannot_upload(client):
    a = register(client, email="a@example.com")
    b = register(client, email="b@example.com")
    ws_a = default_workspace(client, a)
    add_member(ws_a, b["user"]["id"], WorkspaceRole.VIEWER)
    assert upload(client, b, ws_a).status_code == 403


def test_cross_tenant_document_access_is_404(client):
    a = register(client, email="a@example.com")
    b = register(client, email="b@example.com")
    ws_a = default_workspace(client, a)
    ws_b = default_workspace(client, b)
    document_id = upload(client, a, ws_a).json()["document_id"]

    assert client.get(f"/api/v1/documents/{document_id}", headers=ws_header(b, ws_b)).status_code == 404
    assert client.delete(f"/api/v1/documents/{document_id}", headers=ws_header(b, ws_b)).status_code == 404


def test_delete_removes_object(client, storage):
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    document_id = upload(client, tokens, workspace_id).json()["document_id"]
    assert len(storage.objects) == 1

    response = client.delete(f"/api/v1/documents/{document_id}", headers=ws_header(tokens, workspace_id))
    assert response.status_code == 204
    assert storage.objects == {}
    assert client.get("/api/v1/documents", headers=ws_header(tokens, workspace_id)).json() == []
