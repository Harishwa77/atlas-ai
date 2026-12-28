from __future__ import annotations

import io
import re
from typing import Any

SECTION_PATTERNS = {
    "abstract": r"\babstract\b",
    "introduction": r"\b(1\.?\s*)?introduction\b",
    "related work": r"\b(2\.?\s*)?(related work|background|prior work)\b",
    "method": r"\b(3\.?\s*)?(method|methods|approach|architecture|model|proposed)\b",
    "experiments": r"\b(4\.?\s*)?(experiments|experimental setup|evaluation)\b",
    "results": r"\b(5\.?\s*)?(results|findings|performance)\b",
    "limitations": r"\b(limitations|threats to validity)\b",
    "conclusion": r"\b(conclusion|conclusions|future work)\b",
}


def _clean(text: str) -> str:
    text = text.replace("ﬁ", "fi").replace("ﬂ", "fl").replace("\u00ad", "")
    # de-hyphenate line breaks like "node-\nclassification"
    text = re.sub(r"(\w)-\n(\w)", r"\1\2", text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _detect_identifiers(text: str) -> dict[str, str | None]:
    arxiv = re.search(r"arxiv\.org/(?:abs|pdf)/(\d{4}\.\d{4,5}(?:v\d+)?)", text, re.I)
    if not arxiv:
        arxiv = re.search(r"\barxiv:\s*(\d{4}\.\d{4,5}(?:v\d+)?)", text, re.I)
    doi = re.search(r"\bdoi[:\s]*(10\.\d{4,9}/[^\s,;)]+)", text, re.I)
    return {
        "arxiv_id": arxiv.group(1) if arxiv else None,
        "doi": doi.group(1).rstrip(".") if doi else None,
    }


def _detect_sections(page_texts: list[str]) -> list[dict[str, Any]]:
    sections: list[dict[str, Any]] = []
    for pno, text in enumerate(page_texts, start=1):
        for line in text.splitlines():
            s = line.strip()
            if not (3 <= len(s) <= 90):
                continue
            low = s.lower()
            for name, pattern in SECTION_PATTERNS.items():
                if re.fullmatch(pattern, low.strip(".:- \t") or low):
                    sections.append({"section": name, "page": pno, "heading": s[:90]})
                    break
    # dedup by (section,page)
    seen = set(); out = []
    for sec in sections:
        k = (sec["section"], sec["page"])
        if k not in seen:
            seen.add(k); out.append(sec)
    return out


def _guess_title(first_page: str, fallback: str | None) -> str | None:
    if fallback and fallback.strip():
        return fallback.strip()[:180]
    lines = [l.strip() for l in first_page.splitlines() if 8 <= len(l.strip()) <= 180]
    for line in lines[:12]:
        low = line.lower()
        if any(x in low for x in ["arxiv", "doi:", "http", "preprint", "accepted", "conference"]):
            continue
        if re.search(r"[a-zA-Z]", line):
            return line[:180]
    return None


def extract_pdf_text(content: bytes, max_pages: int = 40) -> dict[str, Any]:
    """Extract page-wise text from a PDF using PyMuPDF with pypdf fallback."""
    page_texts: list[str] = []
    engine = None
    try:
        import pymupdf  # type: ignore

        doc = pymupdf.open(stream=content, filetype="pdf")
        for i in range(min(len(doc), max_pages)):
            page_texts.append(_clean(doc[i].get_text("text")))
        total_pages = len(doc)
        doc.close()
        engine = "pymupdf"
    except Exception:
        try:
            from pypdf import PdfReader  # type: ignore

            reader = PdfReader(io.BytesIO(content))
            total_pages = len(reader.pages)
            for i in range(min(total_pages, max_pages)):
                page_texts.append(_clean(reader.pages[i].extract_text() or ""))
            engine = "pypdf"
        except Exception as e:
            raise ValueError(f"Could not parse PDF: {e}")

    joined = "\n\n".join(page_texts)
    chars = sum(len(t) for t in page_texts)
    scanned = chars < 120 or (max_pages >= 1 and len(page_texts) > 0 and chars / len(page_texts) < 40)
    return {
        "engine": engine,
        "total_pages": total_pages,
        "extracted_pages": len(page_texts),
        "page_texts": page_texts,
        "text": joined,
        "char_count": chars,
        "scanned_or_image_only": scanned,
        "sections": _detect_sections(page_texts),
        "identifiers": _detect_identifiers(joined),
        "suggested_title": _guess_title(page_texts[0] if page_texts else "", None),
    }
