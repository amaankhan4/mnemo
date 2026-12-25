FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    FASTEMBED_CACHE_PATH=/models

WORKDIR /app

RUN groupadd --system app && useradd --system --gid app --create-home app

# One image serves the API, the Celery worker, the beat dispatcher and the
# Alembic migration job; only the Compose command differs per service.
COPY pyproject.toml ./
COPY app ./app
RUN pip install --no-cache-dir .

# Bake the configured ONNX embedding model into the image so production never
# downloads model weights from Hugging Face at runtime. Both the API (query
# embeddings) and the worker (chunk embeddings) load it from FASTEMBED_CACHE_PATH.
# A model selected only at runtime is downloaded into /models on first use.
ARG EMBEDDING_MODEL=BAAI/bge-small-en-v1.5
RUN python -c "from fastembed import TextEmbedding; TextEmbedding(model_name='${EMBEDDING_MODEL}')" \
    && chown -R app:app /models

COPY alembic.ini ./
COPY alembic ./alembic

USER app

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
