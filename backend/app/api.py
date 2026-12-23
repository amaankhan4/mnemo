from fastapi import APIRouter

from app.modules.auth.router import router as auth_router
from app.modules.collections.router import router as collections_router
from app.modules.documents.router import router as documents_router
from app.modules.search.router import router as search_router
from app.modules.workspaces.router import router as workspaces_router

api_router = APIRouter()
api_router.include_router(auth_router, prefix="/auth", tags=["auth"])
api_router.include_router(workspaces_router, prefix="/workspaces", tags=["workspaces"])
api_router.include_router(collections_router, prefix="/collections", tags=["collections"])
api_router.include_router(documents_router, prefix="/documents", tags=["documents"])
api_router.include_router(search_router, prefix="/search", tags=["search"])
