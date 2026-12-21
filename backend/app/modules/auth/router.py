from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.deps import get_current_user
from app.modules.auth import service
from app.modules.auth.models import User
from app.modules.auth.schemas import (
    AuthResponse,
    LoginRequest,
    RefreshRequest,
    RegisterRequest,
    TokenResponse,
    UserResponse,
)

router = APIRouter()


def _expires_in() -> int:
    return get_settings().access_token_expire_minutes * 60


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def register(payload: RegisterRequest, db: Session = Depends(get_db)) -> AuthResponse:
    user, access_token, refresh_token = service.register_user(
        db,
        email=payload.email,
        password=payload.password,
        display_name=payload.display_name,
        timezone_name=payload.timezone,
    )
    return AuthResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        expires_in=_expires_in(),
        user=UserResponse.model_validate(user),
    )


@router.post("/login", response_model=AuthResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)) -> AuthResponse:
    user, access_token, refresh_token = service.login(db, email=payload.email, password=payload.password)
    return AuthResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        expires_in=_expires_in(),
        user=UserResponse.model_validate(user),
    )


@router.post("/refresh", response_model=TokenResponse)
def refresh(payload: RefreshRequest, db: Session = Depends(get_db)) -> TokenResponse:
    access_token, refresh_token = service.refresh_tokens(db, refresh_token=payload.refresh_token)
    return TokenResponse(access_token=access_token, refresh_token=refresh_token, expires_in=_expires_in())


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(payload: RefreshRequest, db: Session = Depends(get_db)) -> None:
    service.logout(db, refresh_token=payload.refresh_token)


@router.get("/me", response_model=UserResponse)
def me(user: User = Depends(get_current_user)) -> User:
    return user
