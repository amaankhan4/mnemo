"""File-type detection from magic bytes - never trust the extension or the client's Content-Type."""

from dataclasses import dataclass


@dataclass(frozen=True)
class DetectedType:
    mime_type: str
    source_type: str  # pdf | docx | image | text
    extension: str


_DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

_SIGNATURES: list[tuple[bytes, DetectedType]] = [
    (b"%PDF-", DetectedType("application/pdf", "pdf", ".pdf")),
    (b"PK\x03\x04", DetectedType(_DOCX_MIME, "docx", ".docx")),
    (b"\x89PNG\r\n\x1a\n", DetectedType("image/png", "image", ".png")),
    (b"\xff\xd8\xff", DetectedType("image/jpeg", "image", ".jpg")),
]


def detect_file_type(header: bytes) -> DetectedType | None:
    """Detect from the first bytes of the file. Returns None for unsupported content.

    Note: ZIP magic only tells us it's a ZIP container - DOCX is validated at extraction time.
    """
    for signature, detected in _SIGNATURES:
        if header.startswith(signature):
            return detected
    # Plain text fallback: decodable UTF-8 without NUL bytes.
    if b"\x00" not in header:
        try:
            header.decode("utf-8")
        except UnicodeDecodeError:
            return None
        return DetectedType("text/plain", "text", ".txt")
    return None
