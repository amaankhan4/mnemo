import uuid
from dataclasses import dataclass, replace

from sqlalchemy import ColumnElement, func, select
from sqlalchemy.orm import Session

from app.core.deps import WorkspaceContext
from app.integrations.embeddings import EmbeddingProvider, get_embedding_provider
from app.modules.documents.models import Document, DocumentChunk, DocumentStatus
from app.modules.search.schemas import (
    SearchFilters,
    SearchPagination,
    SearchRequest,
    SearchResponse,
    SearchResult,
)

_SNIPPET_OPTIONS = "StartSel=<mark>, StopSel=</mark>, MaxWords=45, MinWords=15, MaxFragments=1"
_RRF_K = 60
_HYBRID_CANDIDATES = 50


@dataclass
class _Hit:
    chunk_id: uuid.UUID
    document_id: uuid.UUID
    title: str
    source_type: str
    page_number: int | None
    snippet: str
    score: float


def _filter_conditions(filters: SearchFilters) -> list[ColumnElement[bool]]:
    conditions: list[ColumnElement[bool]] = []
    if filters.collection_ids:
        conditions.append(Document.collection_id.in_(filters.collection_ids))
    if filters.document_types:
        conditions.append(Document.source_type.in_(filters.document_types))
    if filters.created_after is not None:
        conditions.append(Document.created_at >= filters.created_after)
    return conditions


def _base_conditions(context: WorkspaceContext, filters: SearchFilters) -> list[ColumnElement[bool]]:
    return [
        Document.workspace_id == context.workspace_id,
        Document.status == DocumentStatus.READY,
        *_filter_conditions(filters),
    ]


def _fallback_snippet(text: str, size: int = 240) -> str:
    if len(text) <= size:
        return text
    return text[:size].rsplit(" ", 1)[0] + "..."


def _keyword_hits(
    db: Session,
    context: WorkspaceContext,
    payload: SearchRequest,
    limit: int | None,
    offset: int = 0,
) -> list[_Hit]:
    tsquery = func.websearch_to_tsquery("english", payload.query)
    rank = func.ts_rank_cd(DocumentChunk.search_vector, tsquery)
    snippet = func.ts_headline("english", DocumentChunk.text, tsquery, _SNIPPET_OPTIONS)
    statement = (
        select(
            DocumentChunk.id.label("chunk_id"),
            DocumentChunk.page_start.label("page_number"),
            Document.id.label("document_id"),
            Document.title,
            Document.source_type,
            snippet.label("snippet"),
            rank.label("rank"),
        )
        .join(Document, Document.id == DocumentChunk.document_id)
        .where(
            *_base_conditions(context, payload.filters),
            DocumentChunk.search_vector.op("@@")(tsquery),
        )
        .order_by(rank.desc(), Document.created_at.desc())
        .offset(offset)
    )
    if limit is not None:
        statement = statement.limit(limit)
    rows = db.execute(statement).all()
    return [
        _Hit(
            chunk_id=row.chunk_id,
            document_id=row.document_id,
            title=row.title,
            source_type=row.source_type,
            page_number=row.page_number,
            snippet=row.snippet,
            score=float(row.rank or 0.0),
        )
        for row in rows
    ]


def _keyword_total(db: Session, context: WorkspaceContext, payload: SearchRequest) -> int:
    tsquery = func.websearch_to_tsquery("english", payload.query)
    return (
        db.scalar(
            select(func.count())
            .select_from(DocumentChunk)
            .join(Document, Document.id == DocumentChunk.document_id)
            .where(
                *_base_conditions(context, payload.filters),
                DocumentChunk.search_vector.op("@@")(tsquery),
            )
        )
        or 0
    )


def _semantic_hits(
    db: Session,
    context: WorkspaceContext,
    payload: SearchRequest,
    embedder: EmbeddingProvider,
    limit: int | None,
    offset: int = 0,
) -> list[_Hit]:
    query_vector = embedder.embed_query(payload.query)
    distance = DocumentChunk.embedding.cosine_distance(query_vector)
    statement = (
        select(
            DocumentChunk.id.label("chunk_id"),
            DocumentChunk.page_start.label("page_number"),
            Document.id.label("document_id"),
            Document.title,
            Document.source_type,
            DocumentChunk.text.label("text"),
            distance.label("distance"),
        )
        .join(Document, Document.id == DocumentChunk.document_id)
        .where(
            *_base_conditions(context, payload.filters),
            DocumentChunk.embedding.is_not(None),
        )
        .order_by(distance)
        .offset(offset)
    )
    if limit is not None:
        statement = statement.limit(limit)
    rows = db.execute(statement).all()
    return [
        _Hit(
            chunk_id=row.chunk_id,
            document_id=row.document_id,
            title=row.title,
            source_type=row.source_type,
            page_number=row.page_number,
            snippet=_fallback_snippet(row.text),
            score=1.0 - float(row.distance),
        )
        for row in rows
    ]


def _semantic_total(db: Session, context: WorkspaceContext, payload: SearchRequest) -> int:
    return (
        db.scalar(
            select(func.count())
            .select_from(DocumentChunk)
            .join(Document, Document.id == DocumentChunk.document_id)
            .where(
                *_base_conditions(context, payload.filters),
                DocumentChunk.embedding.is_not(None),
            )
        )
        or 0
    )


def rrf_fuse(hit_lists: list[list[_Hit]], k: int = _RRF_K) -> list[_Hit]:
    """Reciprocal Rank Fusion: score(d) = sum over lists of 1 / (k + rank(d)).

    Rank-based, so it needs no calibration between incomparable scores
    (ts_rank_cd is not a probability, cosine similarity is).
    """
    scores: dict[uuid.UUID, float] = {}
    best: dict[uuid.UUID, _Hit] = {}
    for hits in hit_lists:
        for rank, hit in enumerate(hits, start=1):
            scores[hit.chunk_id] = scores.get(hit.chunk_id, 0.0) + 1.0 / (k + rank)
            # First list wins for presentation fields (keyword snippets are richer).
            best.setdefault(hit.chunk_id, hit)
    ordered = sorted(scores.items(), key=lambda item: item[1], reverse=True)
    return [replace(best[chunk_id], score=score) for chunk_id, score in ordered]


def _response(hits: list[_Hit], payload: SearchRequest, total: int) -> SearchResponse:
    return SearchResponse(
        results=[
            SearchResult(
                document_id=hit.document_id,
                chunk_id=hit.chunk_id,
                title=hit.title,
                snippet=hit.snippet,
                page_number=hit.page_number,
                score=hit.score,
                source_type=hit.source_type,
            )
            for hit in hits
        ],
        pagination=SearchPagination(page=payload.page, page_size=payload.page_size, total=total),
    )


def search(db: Session, context: WorkspaceContext, payload: SearchRequest) -> SearchResponse:
    offset = (payload.page - 1) * payload.page_size

    if payload.mode == "keyword":
        total = _keyword_total(db, context, payload)
        hits = _keyword_hits(db, context, payload, limit=payload.page_size, offset=offset)
        return _response(hits, payload, total)

    embedder = get_embedding_provider()

    if payload.mode == "semantic":
        total = _semantic_total(db, context, payload)
        hits = _semantic_hits(db, context, payload, embedder, limit=payload.page_size, offset=offset)
        return _response(hits, payload, total)

    # Hybrid: fuse both candidate lists with RRF, then paginate the fused ranking.
    # `total` is the number of fused candidates (an approximation beyond the candidate window).
    keyword_hits = _keyword_hits(db, context, payload, limit=_HYBRID_CANDIDATES)
    semantic_hits = _semantic_hits(db, context, payload, embedder, limit=_HYBRID_CANDIDATES)
    fused = rrf_fuse([keyword_hits, semantic_hits])
    return _response(fused[offset : offset + payload.page_size], payload, len(fused))
