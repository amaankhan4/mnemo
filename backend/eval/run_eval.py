"""Search evaluation harness.

Ingests the labelled corpus into an isolated "Eval" workspace (in the configured
database), runs each query through keyword / semantic / hybrid search, and prints
recall@5, recall@10, MRR and nDCG@10 per mode.

Usage (from backend/):
    .venv\\Scripts\\python.exe -m eval.run_eval
"""

import json
from io import BytesIO
from pathlib import Path

from fastapi import UploadFile
from sqlalchemy import select

from app.core.database import SessionLocal
from app.core.deps import WorkspaceContext
from app.core.security import hash_password
from app.integrations.storage import ObjectStorage
from app.modules.auth.models import User
from app.modules.documents.models import Document
from app.modules.documents.service import upload_document
from app.modules.ingestion.pipeline import process_document_job
from app.modules.search.schemas import SearchRequest
from app.modules.search.service import search
from app.modules.workspaces.models import Workspace, WorkspaceMember, WorkspaceRole
from eval.metrics import mrr, ndcg_at_k, recall_at_k

DATASET_PATH = Path(__file__).with_name("dataset.json")
MODES = ["keyword", "semantic", "hybrid"]
K = 10


class MemoryStorage(ObjectStorage):
    """In-process object storage - the eval runs in a single process."""

    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}

    def put(self, key: str, data: bytes, content_type: str) -> None:
        self.objects[key] = data

    def get(self, key: str) -> bytes:
        return self.objects[key]

    def delete(self, key: str) -> None:
        self.objects.pop(key, None)

    def presigned_url(self, key: str, expires_in: int = 3600) -> str:
        return f"memory://{key}"


def _ensure_context(db) -> WorkspaceContext:
    """Reuse (and reset) a dedicated eval workspace so runs are repeatable."""
    user = db.scalar(select(User).where(User.email == "eval@mnemo.local"))
    if user is None:
        user = User(
            email="eval@mnemo.local",
            password_hash=hash_password("eval-password"),
            display_name="Eval",
            timezone="UTC",
        )
        db.add(user)
        db.flush()
    workspace = db.scalar(select(Workspace).where(Workspace.owner_id == user.id, Workspace.name == "Eval"))
    if workspace is None:
        workspace = Workspace(name="Eval", owner_id=user.id, workspace_type="personal")
        db.add(workspace)
        db.flush()
        db.add(WorkspaceMember(workspace_id=workspace.id, user_id=user.id, role=WorkspaceRole.OWNER))
        db.commit()
    else:
        for document in db.scalars(select(Document).where(Document.workspace_id == workspace.id)):
            db.delete(document)  # chunks cascade at the DB level
        db.commit()
    return WorkspaceContext(workspace_id=workspace.id, user_id=user.id, role=WorkspaceRole.OWNER)


def _ingest(db, context: WorkspaceContext, storage: MemoryStorage, documents: list[dict]) -> dict[str, object]:
    """Ingest the corpus through the real upload + processing pipeline. Returns title -> document id."""
    ids: dict[str, object] = {}
    for document in documents:
        upload = UploadFile(file=BytesIO(document["text"].encode()), filename=f"{document['title']}.txt")
        saved, job = upload_document(db, context, storage, upload)
        result = process_document_job(job.id, storage=storage)
        if result != "done":
            raise RuntimeError(f"Ingestion failed for {document['title']!r}: {result}")
        ids[document["title"]] = saved.id
    return ids


def _ranked_titles(db, context: WorkspaceContext, query: str, mode: str, titles_by_id: dict) -> list[str]:
    response = search(db, context, SearchRequest(query=query, mode=mode, page_size=K))
    ranked: list[str] = []
    for result in response.results:
        title = titles_by_id.get(result.document_id)
        if title and title not in ranked:
            ranked.append(title)
    return ranked


def main() -> None:
    dataset = json.loads(DATASET_PATH.read_text(encoding="utf-8"))
    storage = MemoryStorage()

    with SessionLocal() as db:
        context = _ensure_context(db)
        document_ids = _ingest(db, context, storage, dataset["documents"])
        titles_by_id = {value: key for key, value in document_ids.items()}

        known = set(document_ids)
        for entry in dataset["queries"]:
            unknown = set(entry["relevant"]) - known
            if unknown:
                raise ValueError(f"Query {entry['query']!r} labels unknown documents: {unknown}")

        totals = {mode: {"r5": 0.0, "r10": 0.0, "mrr": 0.0, "ndcg": 0.0} for mode in MODES}
        print(f"{'query':<52} {'mode':<9} {'R@5':>5} {'R@10':>5} {'MRR':>5} {'nDCG':>5}")
        for entry in dataset["queries"]:
            for mode in MODES:
                ranked = _ranked_titles(db, context, entry["query"], mode, titles_by_id)
                r5 = recall_at_k(ranked, entry["relevant"], 5)
                r10 = recall_at_k(ranked, entry["relevant"], 10)
                rr = mrr(ranked, entry["relevant"])
                ndcg = ndcg_at_k(ranked, entry["relevant"], K)
                totals[mode]["r5"] += r5
                totals[mode]["r10"] += r10
                totals[mode]["mrr"] += rr
                totals[mode]["ndcg"] += ndcg
                print(f"{entry['query'][:50]:<52} {mode:<9} {r5:>5.2f} {r10:>5.2f} {rr:>5.2f} {ndcg:>5.2f}")

        count = len(dataset["queries"])
        print("\nAggregate:")
        for mode in MODES:
            t = totals[mode]
            print(
                f"  {mode:<9} R@5={t['r5'] / count:.3f}  R@10={t['r10'] / count:.3f}"
                f"  MRR={t['mrr'] / count:.3f}  nDCG@10={t['ndcg'] / count:.3f}"
            )


if __name__ == "__main__":
    main()
