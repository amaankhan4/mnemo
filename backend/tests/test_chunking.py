from app.modules.ingestion.chunking import chunk_pages
from app.modules.ingestion.extractors import ExtractedPage


def _page(text: str, number: int | None = None) -> ExtractedPage:
    return ExtractedPage(page_number=number, text=text)


def test_short_document_is_one_chunk():
    chunks = chunk_pages([_page("Hello world. " * 10)])
    assert len(chunks) == 1
    assert chunks[0].char_start == 0


def test_long_document_produces_multiple_chunks():
    pages = [_page(("word " * 400).strip(), number=number) for number in range(1, 6)]
    chunks = chunk_pages(pages)
    assert len(chunks) > 1
    assert all(chunk.page_start is not None for chunk in chunks)


def test_page_ranges_never_go_backwards():
    pages = [_page(("word " * 400).strip(), number=number) for number in range(1, 6)]
    chunks = chunk_pages(pages)
    for previous, current in zip(chunks, chunks[1:], strict=False):
        assert (current.page_start or 0) >= (previous.page_start or 0)


def test_offsets_are_monotonic():
    chunks = chunk_pages([_page("paragraph " * 50), _page("second page " * 50, number=2)])
    for previous, current in zip(chunks, chunks[1:], strict=False):
        assert current.char_start >= previous.char_start


def test_oversized_paragraph_is_split():
    chunks = chunk_pages([_page("x" * 10000)], max_size=800)
    assert len(chunks) > 1
    assert all(len(chunk.text) <= 800 * 4 + 10 for chunk in chunks)


def test_consecutive_chunks_overlap():
    page = _page("\n\n".join(f"paragraph number {index} " * 20 for index in range(20)))
    chunks = chunk_pages([page], chunk_size=200, overlap=75)
    assert len(chunks) > 2
    # the overlap means the end of one chunk text reappears at the start of the next
    tail = chunks[0].text.split("\n\n")[-1]
    assert tail in chunks[1].text


def test_no_pages_gives_no_chunks():
    assert chunk_pages([]) == []
