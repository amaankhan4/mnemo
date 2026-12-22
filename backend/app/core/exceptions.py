from typing import Any


class ApiError(Exception):
    def __init__(self, status_code: int, code: str, message: str, details: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details or {}


class BadRequestError(ApiError):
    def __init__(self, code: str = "BAD_REQUEST", message: str = "The request is invalid.") -> None:
        super().__init__(400, code, message)


class UnauthorizedError(ApiError):
    def __init__(self, code: str = "UNAUTHENTICATED", message: str = "Authentication is required.") -> None:
        super().__init__(401, code, message)


class ForbiddenError(ApiError):
    def __init__(self, code: str = "FORBIDDEN", message: str = "You do not have permission to do this.") -> None:
        super().__init__(403, code, message)


class NotFoundError(ApiError):
    def __init__(self, code: str = "NOT_FOUND", message: str = "The requested resource was not found.") -> None:
        super().__init__(404, code, message)


class ConflictError(ApiError):
    def __init__(
        self,
        code: str = "CONFLICT",
        message: str = "The resource already exists.",
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(409, code, message, details)
