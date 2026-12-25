from sqlalchemy.exc import SQLAlchemyError

from app import main as main_module


def test_liveness_endpoint_needs_no_database(client):
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_readiness_reports_ready_when_database_answers(client):
    response = client.get("/health/ready")
    assert response.status_code == 200
    assert response.json() == {"status": "ready"}


def test_readiness_returns_503_when_database_is_unreachable(client, monkeypatch):
    class UnreachableEngine:
        def connect(self):
            raise SQLAlchemyError("database is down")

    monkeypatch.setattr(main_module, "engine", UnreachableEngine())

    response = client.get("/health/ready")
    assert response.status_code == 503
    assert response.json() == {"status": "unavailable"}
