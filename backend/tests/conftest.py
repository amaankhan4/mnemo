import os

TEST_DATABASE_URL = os.environ.get(
    "TEST_DATABASE_URL", "postgresql+psycopg://mnemo:mnemo@localhost:5432/mnemo_test"
)
ADMIN_DATABASE_URL = os.environ.get(
    "ADMIN_DATABASE_URL", "postgresql+psycopg://mnemo:mnemo@localhost:5432/postgres"
)

# Must be set before any app module is imported.
os.environ["DATABASE_URL"] = TEST_DATABASE_URL
os.environ.setdefault("SECRET_KEY", "test-secret-key-with-at-least-32-bytes!")

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text

from app.integrations.storage import ObjectStorage


def _ensure_test_database() -> None:
    admin = create_engine(ADMIN_DATABASE_URL, isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        exists = conn.execute(text("SELECT 1 FROM pg_database WHERE datname = 'mnemo_test'")).scalar()
        if not exists:
            conn.execute(text("CREATE DATABASE mnemo_test"))
    admin.dispose()


@pytest.fixture(scope="session")
def engine():
    _ensure_test_database()
    import app.models  # noqa: F401  (register tables on Base.metadata)
    from app.core.database import Base
    from app.core.database import engine as app_engine

    Base.metadata.create_all(app_engine)
    yield app_engine
    Base.metadata.drop_all(app_engine)


@pytest.fixture(autouse=True)
def clean_db(engine):
    from app.core.database import Base

    table_names = ", ".join(table.name for table in Base.metadata.sorted_tables)
    with engine.begin() as conn:
        conn.execute(text(f"TRUNCATE {table_names} CASCADE"))


class InMemoryStorage(ObjectStorage):
    """Test double for S3-compatible storage."""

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


@pytest.fixture
def storage() -> InMemoryStorage:
    return InMemoryStorage()


@pytest.fixture
def client(storage: InMemoryStorage):
    from app.integrations.storage import get_storage
    from app.main import app

    app.dependency_overrides[get_storage] = lambda: storage
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()
