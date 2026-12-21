import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.exceptions import ConflictError, UnauthorizedError
from app.core.security import (
    create_access_token,
    generate_refresh_token,
    hash_password,
    hash_token,
    verify_password,
)
from app.modules.auth.models import RefreshToken, User
from app.modules.workspaces.models import Workspace, WorkspaceMember, WorkspaceRole


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _issue_refresh_token(
    db: Session,
    user_id: uuid.UUID,
    family_id: uuid.UUID | None = None,
    absolute_expires_at: datetime | None = None,
) -> tuple[str, RefreshToken]:
    settings = get_settings()
    now = _utcnow()
    raw_token = generate_refresh_token()
    absolute = absolute_expires_at or (now + timedelta(days=settings.refresh_family_max_days))
    token = RefreshToken(
        user_id=user_id,
        token_hash=hash_token(raw_token),
        family_id=family_id or uuid.uuid4(),
        expires_at=min(now + timedelta(days=settings.refresh_token_expire_days), absolute),
        absolute_expires_at=absolute,
    )
    db.add(token)
    db.flush()
    return raw_token, token


def _revoke_family(db: Session, family_id: uuid.UUID, now: datetime) -> None:
    db.execute(
        update(RefreshToken)
        .where(RefreshToken.family_id == family_id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=now)
    )


def register_user(
    db: Session,
    *,
    email: str,
    password: str,
    display_name: str,
    timezone_name: str = "UTC",
) -> tuple[User, str, str]:
    """Create the user, their personal workspace, and a first token pair."""
    email = email.lower()
    if db.scalar(select(User.id).where(User.email == email)) is not None:
        raise ConflictError("EMAIL_ALREADY_REGISTERED", "An account with this email already exists.")

    user = User(
        email=email,
        password_hash=hash_password(password),
        display_name=display_name,
        timezone=timezone_name,
    )
    db.add(user)
    db.flush()

    workspace = Workspace(name=f"{display_name}'s workspace", owner_id=user.id)
    db.add(workspace)
    db.flush()
    db.add(WorkspaceMember(workspace_id=workspace.id, user_id=user.id, role=WorkspaceRole.OWNER))

    access_token = create_access_token(user.id)
    refresh_token, _ = _issue_refresh_token(db, user.id)
    db.commit()
    return user, access_token, refresh_token


def login(db: Session, *, email: str, password: str) -> tuple[User, str, str]:
    user = db.scalar(select(User).where(User.email == email.lower()))
    if user is None or not verify_password(password, user.password_hash) or user.status != "active":
        raise UnauthorizedError("INVALID_CREDENTIALS", "Invalid email or password.")
    access_token = create_access_token(user.id)
    refresh_token, _ = _issue_refresh_token(db, user.id)
    db.commit()
    return user, access_token, refresh_token


def refresh_tokens(db: Session, *, refresh_token: str) -> tuple[str, str]:
    """Rotate a refresh token. Reuse of an already-rotated token revokes the whole family."""
    token = db.scalar(
        select(RefreshToken).where(RefreshToken.token_hash == hash_token(refresh_token)).with_for_update()
    )
    if token is None:
        raise UnauthorizedError("INVALID_REFRESH_TOKEN", "The refresh token is invalid.")

    now = _utcnow()
    if token.revoked_at is not None or token.replaced_by_id is not None:
        _revoke_family(db, token.family_id, now)
        db.commit()
        raise UnauthorizedError(
            "REFRESH_TOKEN_REUSED",
            "Refresh token reuse detected. All sessions in this family were revoked - log in again.",
        )
    if token.expires_at <= now or token.absolute_expires_at <= now:
        token.revoked_at = now
        db.commit()
        raise UnauthorizedError("REFRESH_TOKEN_EXPIRED", "The refresh token has expired.")

    new_raw, new_token = _issue_refresh_token(db, token.user_id, token.family_id, token.absolute_expires_at)
    token.replaced_by_id = new_token.id
    access_token = create_access_token(token.user_id)
    db.commit()
    return access_token, new_raw


def logout(db: Session, *, refresh_token: str) -> None:
    token = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(refresh_token)))
    if token is not None:
        _revoke_family(db, token.family_id, _utcnow())
        db.commit()
