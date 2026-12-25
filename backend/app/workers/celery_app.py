from celery import Celery

import app.models  # noqa: F401  (register every model on Base.metadata before any task runs)
from app.core.config import get_settings

_settings = get_settings()

celery_app = Celery("mnemo", broker=_settings.redis_url, backend=_settings.redis_url)

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    # At-least-once: an unacknowledged task is redelivered if the worker dies.
    # That is exactly why the processing pipeline must be idempotent.
    task_acks_late=True,
    # One task in flight per worker process - long ingestion tasks shouldn't prefetch.
    worker_prefetch_multiplier=1,
    broker_connection_retry_on_startup=True,
    include=["app.workers.tasks"],
)

# The dispatcher loop: every minute, recover abandoned jobs and enqueue everything
# that is pending. This is the outbox relay - the API never talks to the broker.
celery_app.conf.beat_schedule = {
    "sweep-jobs": {
        "task": "ingestion.sweep_jobs",
        "schedule": 60.0,
    },
}
