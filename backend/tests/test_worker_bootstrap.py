"""Worker bootstrap regression tests.

Each test starts a fresh interpreter that imports only ``app.workers.celery_app``
(the way ``celery -A app.workers.celery_app`` does) so in-process imports made by
other tests cannot mask missing task or model registration.
"""

import subprocess
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]


def _run_isolated(code: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-c", code],
        cwd=BACKEND_DIR,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )


def test_worker_bootstrap_registers_both_tasks():
    result = _run_isolated(
        "from app.workers.celery_app import celery_app\n"
        "celery_app.loader.import_default_modules()\n"
        "print(','.join(sorted(k for k in celery_app.tasks if k.startswith('ingestion.'))))\n"
    )

    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == "ingestion.process_document,ingestion.sweep_jobs"


def test_worker_bootstrap_registers_complete_model_graph():
    result = _run_isolated(
        "from app.workers.celery_app import celery_app\n"
        "celery_app.loader.import_default_modules()\n"
        "from app.core.database import Base\n"
        "for table in Base.metadata.tables.values():\n"
        "    for fk in table.foreign_keys:\n"
        "        fk.column\n"
        "print(','.join(sorted(Base.metadata.tables)))\n"
    )

    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == (
        "collections,document_chunks,documents,processing_jobs,"
        "refresh_tokens,users,workspace_members,workspaces"
    )
