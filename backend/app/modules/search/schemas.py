import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


class SearchFilters(BaseModel):
    collection_ids: list[uuid.UUID] = []
    document_types: list[str] = []
    created_after: datetime | None = None


class SearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=500)
    mode: Literal["keyword", "semantic", "hybrid"] = "keyword"
    filters: SearchFilters = SearchFilters()
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=20, ge=1, le=100)


class SearchResult(BaseModel):
    document_id: uuid.UUID
    chunk_id: uuid.UUID
    title: str
    snippet: str
    page_number: int | None
    score: float
    source_type: str


class SearchPagination(BaseModel):
    page: int
    page_size: int
    total: int


class SearchResponse(BaseModel):
    results: list[SearchResult]
    pagination: SearchPagination
