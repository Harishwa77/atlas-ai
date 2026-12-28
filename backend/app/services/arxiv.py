from __future__ import annotations

import re
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from typing import Any

NS = {"a": "http://www.w3.org/2005/Atom"}
UA = {"User-Agent": "ATLAS Research Assistant/0.5 (mailto:atlas@example.org)"}


def _get(url: str, timeout: int = 12) -> bytes | None:
    try:
        req = urllib.request.Request(url, headers=UA)
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.read()
    except Exception:
        return None


def fetch_arxiv(arxiv_url_or_id: str) -> dict[str, Any] | None:
    """Fetch metadata from arXiv API. Returns None on failure."""
    m = re.search(r"(\d{4}\.\d{4,5}(v\d+)?|[a-z\-]+/\d{7})", arxiv_url_or_id, re.I)
    if not m:
        return None
    arxiv_id = m.group(1)
    xml = _get(f"https://export.arxiv.org/api/query?id_list={urllib.parse.quote(arxiv_id)}")
    if not xml:
        return None
    try:
        root = ET.fromstring(xml)
        entry = root.find("a:entry", NS)
        if entry is None:
            return None
        title = (entry.findtext("a:title", default="", namespaces=NS) or "").strip().replace("\n", " ")
        summary = (entry.findtext("a:summary", default="", namespaces=NS) or "").strip()
        authors = [(a.findtext("a:name", default="", namespaces=NS) or "").strip() for a in entry.findall("a:author", NS)]
        published = (entry.findtext("a:published", default="", namespaces=NS) or "").strip()
        link = (entry.findtext("a:id", default="", namespaces=NS) or "").strip()
        if not title and not summary:
            return None
        return {"arxiv_id": arxiv_id, "title": title, "abstract": summary, "authors": [a for a in authors if a], "published": published, "url": link or arxiv_url_or_id}
    except Exception:
        return None


def search_arxiv(query: str, max_results: int = 5) -> list[dict[str, Any]]:
    q = urllib.parse.quote(query)
    xml = _get(f"https://export.arxiv.org/api/query?search_query=all:{q}&start=0&max_results={max_results}&sortBy=relevance")
    if not xml:
        return []
    try:
        root = ET.fromstring(xml)
        out = []
        for entry in root.findall("a:entry", NS):
            title = (entry.findtext("a:title", default="", namespaces=NS) or "").strip().replace("\n", " ")
            if not title:
                continue
            arxiv_id = (entry.findtext("a:id", default="", namespaces=NS) or "").rsplit("/", 1)[-1]
            out.append({
                "title": title,
                "abstract": (entry.findtext("a:summary", default="", namespaces=NS) or "").strip(),
                "authors": [(a.findtext("a:name", default="", namespaces=NS) or "").strip() for a in entry.findall("a:author", NS)],
                "published": (entry.findtext("a:published", default="", namespaces=NS) or "").strip(),
                "url": f"https://arxiv.org/abs/{arxiv_id}",
                "arxiv_id": arxiv_id,
                "source": "arXiv",
            })
        return out
    except Exception:
        return []
