import uuid

from app.modules.ingestion.pipeline import process_document_job
from tests.helpers import default_workspace, register, ws_header


def ingest(client, storage, tokens, workspace_id, text, filename="doc.txt", collection_id=None):
    data = {"collection_id": str(collection_id)} if collection_id else {}
    response = client.post(
        "/api/v1/documents/upload",
        headers=ws_header(tokens, workspace_id),
        files={"file": (filename, text.encode(), "text/plain")},
        data=data,
    )
    assert response.status_code == 202, response.text
    body = response.json()
    assert process_document_job(uuid.UUID(body["job_id"]), storage=storage) == "done"
    return body["document_id"]


def search(client, tokens, workspace_id, query, **extra):
    return client.post(
        "/api/v1/search",
        json={"query": query, **extra},
        headers=ws_header(tokens, workspace_id),
    )


def test_keyword_search_finds_matching_document(client, storage):
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    postgres_doc = ingest(
        client, storage, tokens, workspace_id,
        "PostgreSQL uses B-tree indexes for range queries and GIN indexes for full-text search.",
    )
    ingest(client, storage, tokens, workspace_id, "React components render the dashboard interface.")

    response = search(client, tokens, workspace_id, "GIN index full-text")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["pagination"]["total"] == 1
    assert body["results"][0]["document_id"] == postgres_doc
    assert "<mark>" in body["results"][0]["snippet"]


def test_search_is_tenant_isolated(client, storage):
    a = register(client, email="a@example.com")
    b = register(client, email="b@example.com")
    ws_a = default_workspace(client, a)
    ws_b = default_workspace(client, b)
    ingest(client, storage, a, ws_a, "secret postgres knowledge")

    response = search(client, b, ws_b, "postgres")
    assert response.status_code == 200
    assert response.json()["results"] == []
    assert response.json()["pagination"]["total"] == 0


def test_search_collection_filter(client, storage):
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    collection_id = client.post(
        "/api/v1/collections", json={"name": "Research"}, headers=ws_header(tokens, workspace_id)
    ).json()["id"]

    inside = ingest(client, storage, tokens, workspace_id, "postgres indexing notes", collection_id=collection_id)
    ingest(client, storage, tokens, workspace_id, "postgres indexing elsewhere")

    unfiltered = search(client, tokens, workspace_id, "postgres indexing")
    assert unfiltered.json()["pagination"]["total"] == 2

    filtered = search(client, tokens, workspace_id, "postgres indexing", filters={"collection_ids": [collection_id]})
    body = filtered.json()
    assert body["pagination"]["total"] == 1
    assert body["results"][0]["document_id"] == inside


def test_search_pagination(client, storage):
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    for index in range(3):
        ingest(client, storage, tokens, workspace_id, f"postgres indexing notes number {index}")

    page_one = search(client, tokens, workspace_id, "postgres indexing", page=1, page_size=2).json()
    assert page_one["pagination"]["total"] == 3
    assert len(page_one["results"]) == 2

    page_two = search(client, tokens, workspace_id, "postgres indexing", page=2, page_size=2).json()
    assert len(page_two["results"]) == 1
    assert {r["chunk_id"] for r in page_one["results"]} & {r["chunk_id"] for r in page_two["results"]} == set()


def test_stopword_only_query_returns_empty(client, storage):
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    ingest(client, storage, tokens, workspace_id, "some postgres content")

    response = search(client, tokens, workspace_id, "the and of")
    assert response.status_code == 200
    assert response.json()["results"] == []


def test_semantic_search_finds_nearest_chunk(client, storage):
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    target = ingest(client, storage, tokens, workspace_id, "postgres indexing strategies for databases")
    ingest(client, storage, tokens, workspace_id, "react components and hooks for interfaces")

    response = search(client, tokens, workspace_id, "postgres indexing", mode="semantic")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["results"]
    assert body["results"][0]["document_id"] == target


def test_hybrid_search_returns_results(client, storage):
    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    ingest(client, storage, tokens, workspace_id, "postgres indexing strategies")

    response = search(client, tokens, workspace_id, "postgres indexing", mode="hybrid")
    assert response.status_code == 200, response.text
    assert response.json()["results"]


def test_rrf_fusion_prefers_items_in_both_lists():
    from app.modules.search.service import _Hit, rrf_fuse

    a, b, c = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()

    def hit(chunk_id, snippet="plain"):
        return _Hit(
            chunk_id=chunk_id,
            document_id=uuid.uuid4(),
            title="t",
            source_type="text",
            page_number=None,
            snippet=snippet,
            score=0.0,
        )

    keyword = [hit(a), hit(b, snippet="<mark>keyword</mark>")]
    semantic = [hit(b, snippet="plain"), hit(c, snippet="plain")]
    fused = rrf_fuse([keyword, semantic])

    assert fused[0].chunk_id == b  # appears in both lists -> highest score
    assert {h.chunk_id for h in fused} == {a, b, c}
    assert fused[0].snippet == "<mark>keyword</mark>"  # presentation fields prefer the first list


def test_chunk_without_embedding_still_keyword_searchable(client, storage):
    from sqlalchemy import update

    tokens = register(client)
    workspace_id = default_workspace(client, tokens)
    ingest(client, storage, tokens, workspace_id, "postgres indexing strategies")

    from app.core.database import SessionLocal
    from app.modules.documents.models import DocumentChunk

    with SessionLocal() as db:
        db.execute(update(DocumentChunk).values(embedding=None))
        db.commit()

    # keyword search is the floor - it must work with no embeddings at all
    assert search(client, tokens, workspace_id, "postgres").json()["results"]
    assert search(client, tokens, workspace_id, "postgres", mode="semantic").json()["results"] == []
