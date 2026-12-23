"""Embedding provider abstraction.

Kept separate from LLMProvider: not every LLM provider serves compatible embeddings,
and embeddings must work with no LLM configured at all.
"""

from abc import ABC, abstractmethod
from functools import lru_cache

from app.core.config import get_settings


class EmbeddingProvider(ABC):
    model: str
    dimensions: int

    @abstractmethod
    def embed_passages(self, texts: list[str]) -> list[list[float]]:
        """Embed documents/chunks for indexing."""

    @abstractmethod
    def embed_query(self, text: str) -> list[float]:
        """Embed a search query (some models use an asymmetric prefix for queries)."""


class FastEmbedProvider(EmbeddingProvider):
    """Local ONNX embeddings via fastembed - no torch, runs on CPU."""

    def __init__(self, model: str, dimensions: int) -> None:
        from fastembed import TextEmbedding

        self.model = model
        self.dimensions = dimensions
        self._engine = TextEmbedding(model_name=model)

    def embed_passages(self, texts: list[str]) -> list[list[float]]:
        return [vector.tolist() for vector in self._engine.embed(texts)]

    def embed_query(self, text: str) -> list[float]:
        return next(iter(self._engine.query_embed(text))).tolist()


@lru_cache
def get_embedding_provider() -> EmbeddingProvider:
    settings = get_settings()
    return FastEmbedProvider(settings.embedding_model, settings.embedding_dimensions)
