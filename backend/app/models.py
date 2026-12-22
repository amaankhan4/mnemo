"""Import every module's models so they register on Base.metadata.

Used by Alembic autogenerate and by the test suite.
"""

from app.modules.auth.models import RefreshToken, User  # noqa: F401
from app.modules.collections.models import Collection  # noqa: F401
from app.modules.documents.models import Document, ProcessingJob  # noqa: F401
from app.modules.workspaces.models import Workspace, WorkspaceMember  # noqa: F401
