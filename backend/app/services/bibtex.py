from __future__ import annotations

import re
from typing import Any


def citation_key(title: str, year: int | str | None = None) -> str:
    words = re.findall(r"[a-zA-Z]{3,}", title.lower())
    first = words[0] if words else "ref"
    surname = first[:10]
    y = str(year) if year else "nd"
    return f"{surname}{y}"


def paper_bibtex(entry: dict[str, Any]) -> tuple[str, str]:
    title = entry.get("title") or "Untitled"
    authors = entry.get("authors") or []
    author_str = " and ".join(authors) if authors else "Unknown"
    year = entry.get("year") or (str(entry.get("published", ""))[:4] if entry.get("published") else None)
    key = citation_key(title, year)
    doi = entry.get("doi")
    url = entry.get("url")
    arxiv = entry.get("arxiv_id") or entry.get("arxiv")
    fields = [f"  title={{{title}}}", f"  author={{{author_str}}}"]
    if year:
        fields.append(f"  year={{{year}}}")
    if entry.get("venue"):
        fields.append(f"  booktitle={{{entry['venue']}}}")
    if doi:
        fields.append(f"  doi={{{doi}}}")
    if arxiv:
        fields.append(f"  eprint={{{arxiv}}}")
        fields.append("  archivePrefix={arXiv}")
    if url:
        fields.append(f"  url={{{url}}}")
    etype = "article" if entry.get("venue") or doi else "misc"
    return key, f"@{etype}{{{key},\n" + ",\n".join(fields) + "\n}"


def build_bibtex(entries: list[dict[str, Any]]) -> str:
    blocks = []
    seen = set()
    for e in entries:
        key, bib = paper_bibtex(e)
        if key in seen:
            continue
        seen.add(key)
        blocks.append(bib)
    return "\n\n".join(blocks) + "\n"
