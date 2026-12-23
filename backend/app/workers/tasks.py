import uuid

from app.modules.ingestion.pipeline import process_document_job, sweep_jobs
from app.workers.celery_app import celery_app


@celery_app.task(name="ingestion.process_document")
def process_document_task(job_id: str) -> str:
    return process_document_job(uuid.UUID(job_id))


@celery_app.task(name="ingestion.sweep_jobs")
def sweep_jobs_task() -> int:
    job_ids = sweep_jobs()
    for job_id in job_ids:
        process_document_task.delay(str(job_id))
    return len(job_ids)
