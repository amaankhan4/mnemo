from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import WorkspaceContext, get_workspace_context
from app.modules.search import service
from app.modules.search.schemas import SearchRequest, SearchResponse

router = APIRouter()


@router.post("", response_model=SearchResponse)
def search(
    payload: SearchRequest,
    context: WorkspaceContext = Depends(get_workspace_context),
    db: Session = Depends(get_db),
) -> SearchResponse:
    return service.search(db, context, payload)
