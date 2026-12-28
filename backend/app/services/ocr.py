from __future__ import annotations

import io
from typing import Any


def ocr_available() -> bool:
    try:
        import pytesseract  # type: ignore
        from PIL import Image  # type: ignore
        return True
    except Exception:
        return False


def ocr_pdf(content: bytes, max_pages: int = 10) -> dict[str, Any]:
    """OCR image-only PDFs using pytesseract + tesseract binary. Optional feature."""
    if not ocr_available():
        return {"ok": False, "reason": "OCR not installed. Install pytesseract + Tesseract OCR binary and requirements-ocr.txt."}
    try:
        import pymupdf  # type: ignore
        import pytesseract  # type: ignore
        from PIL import Image  # type: ignore

        doc = pymupdf.open(stream=content, filetype="pdf")
        pages = []
        for i in range(min(len(doc), max_pages)):
            pix = doc[i].get_pixmap(dpi=180)
            img = Image.open(io.BytesIO(pix.tobytes("png")))
            pages.append(pytesseract.image_to_string(img).strip())
        total = len(doc)
        doc.close()
        return {"ok": True, "engine": "tesseract-ocr", "total_pages": total, "page_texts": pages, "text": "\n\n".join(pages)}
    except Exception as e:
        return {"ok": False, "reason": f"OCR failed: {e}"}
