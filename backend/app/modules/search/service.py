from sqlalchemy import ColumnElement, func, select
from sqlalchemy.orm import Session

from app.core.deps import WorkspaceContext
from app.core.exceptions import ApiError
from app.modules.documents.models import Document, DocumentChunk, DocumentStatus
from app.modules.search.schemas import SearchFilters, SearchPagination, SearchRequest, SearchResponse, SearchResult

_SNIPPET_OPTIONS = "StartSel=<mark>, StopSel=</mark>, MaxWords=45, MinWords=15, MaxFragments=1"


def _filter_conditions(filters: SearchFilters) -> list[ColumnElement[bool]]:
    conditions: list[ColumnElement[bool]] = []
    if filters.collection_ids:
        conditions.append(Document.collection_id.in_(filters.collection_ids))
    if filters.document_types:
        conditions.append(Document.source_type.in_(filters.document_types))
    if filters.created_after is not None:
        conditions.append(Document.created_at >= filters.created_after)
    return conditions


def search(db: Session, context: WorkspaceContext, payload: SearchRequest) -> SearchResponse:
    if payload.mode != "keyword":
        raise ApiError(
            400,
            "SEARCH_MODE_UNAVAILABLE",
            f"'{payload.mode}' search arrives with the embeddings milestone. Use mode='keyword'.",
        )

    tsquery = func.websearch_to_tsquery("english", payload.query)
    conditions = [
        Document.workspace_id == context.workspace_id,
        Document.status == DocumentStatus.READY,
        DocumentChunk.search_vector.op("@@")(tsquery),
        *_filter_conditions(payload.filters),
    ]

    total = db.scalar(
        select(func.count())
        .select_from(DocumentChunk)
        .join(Document, Document.id == DocumentChunk.document_id)
        .where(*conditions)
    )

    snippet = func.ts_headline("english", DocumentChunk.text, tsquery, _SNIPPET_OPTIONS)
    rank = func.ts_rank_cd(DocumentChunk.search_vector, tsquery)

    rows = db.execute(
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
        .where(*conditions)
        .order_by(rank.desc(), Document.created_at.desc())
        .offset((payload.page - 1) * payload.page_size)
        .limit(payload.page_size)
    ).all()

    results = [
        SearchResult(
            document_id=row.document_id,
            chunk_id=row.chunk_id,
            title=row.title,
            snippet=row.snippet,
            page_number=row.page_number,
            score=float(row.rank or 0.0),
            source_type=row.source_type,
        )
        for row in rows
    ]
    return SearchResponse(
        results=results,
        pagination=SearchPagination(page=payload.page, page_size=payload.page_size, total=total or 0),
    )
