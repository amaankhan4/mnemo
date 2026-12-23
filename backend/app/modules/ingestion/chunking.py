"""Structure-aware chunking.

Splits extracted pages into token-bounded chunks while preserving:
- page ranges (for citations)
- character offsets into the concatenated document text (for precise citations later)
- paragraph boundaries whenever possible.

Token counts are estimated (4 chars ~ 1 token) - v1 does not depend on a model tokenizer.
"""

from dataclasses import dataclass

from app.modules.ingestion.extractors import ExtractedPage

CHARS_PER_TOKEN = 4


@dataclass(frozen=True)
class Chunk:
    text: str
    page_start: int | None
    page_end: int | None
    char_start: int
    char_end: int


@dataclass(frozen=True)
class _Segment:
    text: str
    page_number: int | None
    start: int
    end: int


def _tokens(text: str) -> int:
    return max(1, (len(text) + CHARS_PER_TOKEN - 1) // CHARS_PER_TOKEN)


def _split_paragraphs(text: str) -> list[str]:
    paragraphs = [part.strip() for part in text.split("\n\n")]
    return [part for part in paragraphs if part]


def _segments(pages: list[ExtractedPage]) -> list[_Segment]:
    segments: list[_Segment] = []
    offset = 0
    for page in pages:
        for paragraph in _split_paragraphs(page.text):
            segments.append(_Segment(paragraph, page.page_number, offset, offset + len(paragraph)))
            offset += len(paragraph) + 2  # "\n\n" separator
    return segments


def _split_oversized(segment: _Segment, max_size: int) -> list[_Segment]:
    max_chars = max_size * CHARS_PER_TOKEN
    if len(segment.text) <= max_chars:
        return [segment]
    pieces: list[_Segment] = []
    start = 0
    while start < len(segment.text):
        end = min(start + max_chars, len(segment.text))
        if end < len(segment.text):
            cut = segment.text.rfind(" ", start, end)
            if cut > start:
                end = cut
        pieces.append(
            _Segment(segment.text[start:end].strip(), segment.page_number, segment.start + start, segment.start + end)
        )
        start = end
    return pieces


def _build_chunk(segments: list[_Segment]) -> Chunk:
    pages = [segment.page_number for segment in segments if segment.page_number is not None]
    return Chunk(
        text="\n\n".join(segment.text for segment in segments),
        page_start=min(pages) if pages else None,
        page_end=max(pages) if pages else None,
        char_start=segments[0].start,
        char_end=segments[-1].end,
    )


def _tail_overlap(segments: list[_Segment], overlap: int) -> list[_Segment]:
    """Keep trailing segments up to the overlap budget (never a segment much bigger than it)."""
    tail: list[_Segment] = []
    tokens = 0
    for segment in reversed(segments):
        segment_tokens = _tokens(segment.text)
        if tokens + segment_tokens > overlap * 2:
            break
        tail.insert(0, segment)
        tokens += segment_tokens
        if tokens >= overlap:
            break
    return tail


def chunk_pages(
    pages: list[ExtractedPage],
    chunk_size: int = 500,
    overlap: int = 75,
    max_size: int = 800,
    min_size: int = 50,
) -> list[Chunk]:
    segments: list[_Segment] = []
    for segment in _segments(pages):
        segments.extend(_split_oversized(segment, max_size))

    groups: list[list[_Segment]] = []
    current: list[_Segment] = []
    current_tokens = 0
    for segment in segments:
        segment_tokens = _tokens(segment.text)
        if current and current_tokens + segment_tokens > chunk_size:
            groups.append(current)
            current = _tail_overlap(current, overlap)
            current_tokens = sum(_tokens(part.text) for part in current)
        current.append(segment)
        current_tokens += segment_tokens
    if current:
        groups.append(current)

    # A tiny trailing chunk is merged into its predecessor rather than emitted alone.
    if len(groups) > 1 and sum(_tokens(part.text) for part in groups[-1]) < min_size:
        merged = groups[-2] + groups[-1]
        groups[-2:] = [merged]

    return [_build_chunk(group) for group in groups]
