import uuid

from app.workers import tasks
from tests.helpers import default_workspace, register, ws_header


def upload(client, tokens, workspace_id):
    response = client.post(
        "/api/v1/documents/upload",
        headers=ws_header(tokens, workspace_id),
        files={"file": ("notes.txt", b"Some text about PostgreSQL.", "text/plain")},
    )
    assert response.status_code == 202, response.text
    return response.json()


def test_beat_schedule_contains_sweeper():
    from app.workers.celery_app import celery_app

    assert "sweep-jobs" in celery_app.conf.beat_schedule
    assert celery_app.conf.beat_schedule["sweep-jobs"]["task"] == "ingestion.sweep_jobs"


def test_sweep_task_dispatches_every_ready_job(client, monkeypatch):
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    body = upload(client, tokens, workspace_id)

    dispatched: list[str] = []
    monkeypatch.setattr(tasks.process_document_task, "delay", lambda job_id: dispatched.append(job_id))

    count = tasks.sweep_jobs_task()
    assert count == 1
    assert dispatched == [body["job_id"]]
    assert uuid.UUID(dispatched[0]) == uuid.UUID(body["job_id"])
