"""Extract plain text (with page numbers) from supported source types."""

from dataclasses import dataclass
from io import BytesIO


class ExtractionError(Exception):
    pass


@dataclass(frozen=True)
class ExtractedPage:
    page_number: int | None
    text: str


def extract_document(data: bytes, source_type: str) -> list[ExtractedPage]:
    if source_type == "pdf":
        return _extract_pdf(data)
    if source_type == "docx":
        return _extract_docx(data)
    if source_type == "text":
        return [ExtractedPage(page_number=None, text=data.decode("utf-8", errors="replace"))]
    if source_type == "image":
        raise ExtractionError("OCR is not configured on this deployment yet.")
    raise ExtractionError(f"Unsupported source type: {source_type}")


def _extract_pdf(data: bytes) -> list[ExtractedPage]:
    import fitz  # PyMuPDF

    try:
        pdf = fitz.open(stream=data, filetype="pdf")
    except Exception as exc:
        raise ExtractionError(f"Could not open PDF: {exc}") from exc
    pages: list[ExtractedPage] = []
    with pdf:
        for index, page in enumerate(pdf, start=1):
            text = page.get_text().strip()
            if text:
                pages.append(ExtractedPage(page_number=index, text=text))
    if not pages:
        raise ExtractionError("The PDF contains no extractable text (scanned document? OCR comes later).")
    return pages


def _extract_docx(data: bytes) -> list[ExtractedPage]:
    import docx

    try:
        document = docx.Document(BytesIO(data))
    except Exception as exc:
        raise ExtractionError(f"Could not open DOCX: {exc}") from exc
    paragraphs = [paragraph.text.strip() for paragraph in document.paragraphs if paragraph.text.strip()]
    if not paragraphs:
        raise ExtractionError("The DOCX contains no extractable text.")
    # DOCX has no intrinsic page numbers until rendered.
    return [ExtractedPage(page_number=None, text="\n\n".join(paragraphs))]
