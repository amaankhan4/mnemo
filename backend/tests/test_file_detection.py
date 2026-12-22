from app.modules.ingestion.file_detection import detect_file_type


def test_pdf_detected_by_signature():
    detected = detect_file_type(b"%PDF-1.7\n...")
    assert detected is not None
    assert detected.source_type == "pdf"
    assert detected.mime_type == "application/pdf"


def test_png_detected():
    detected = detect_file_type(b"\x89PNG\r\n\x1a\nrest")
    assert detected is not None
    assert detected.mime_type == "image/png"


def test_zip_container_treated_as_docx():
    detected = detect_file_type(b"PK\x03\x04rest")
    assert detected is not None
    assert detected.source_type == "docx"


def test_plain_text_fallback():
    detected = detect_file_type(b"hello world")
    assert detected is not None
    assert detected.source_type == "text"


def test_binary_garbage_rejected():
    assert detect_file_type(b"\x00\x01\x02\xff\xfe") is None
    assert detect_file_type(b"\xff\xfe\xfa\xfb") is None
