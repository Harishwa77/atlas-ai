from __future__ import annotations

import json
import re
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Any

from .arxiv import search_arxiv

UA = {"User-Agent": "ATLAS Research Assistant/0.5 (mailto:atlas@example.org)"}
TERM_STOP = {
    "the","and","for","with","from","that","this","using","based","our","paper","project","approach","method","model",
    "we","show","results","improve","improves","over","on","in","of","to","a","an","is","are","new","novel","can","via"
}

REPO_QUERY_STOP = TERM_STOP | {
    "github", "readme", "implementation", "implemented", "repository", "code", "software",
    "system", "using", "use", "project", "data", "results", "research", "tool", "tools",
}


def _get_json(url: str, timeout: int = 10) -> dict[str, Any] | None:
    try:
        req = urllib.request.Request(url, headers=UA)
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8", errors="ignore"))
    except Exception:
        return None


def search_openalex(query: str, per_page: int = 8) -> list[dict[str, Any]]:
    url = "https://api.openalex.org/works?search=" + urllib.parse.quote(query) + f"&filter=is_oa:true&per-page={per_page}&sort=relevance_score:desc"
    data = _get_json(url)
    if not data:
        return []
    out = []
    for w in data.get("results", []):
        authors = []
        for a in (w.get("authorships") or [])[:6]:
            name = (a.get("author") or {}).get("display_name")
            if name:
                authors.append(name)
        loc = ((w.get("primary_location") or {}).get("source") or {}).get("display_name")
        abstract_inv = w.get("abstract_inverted_index") or {}
        abstract = ""
        if abstract_inv:
            positions = []
            for word, idxs in abstract_inv.items():
                for i in idxs:
                    positions.append((i, word))
            positions.sort()
            abstract = " ".join(w for _, w in positions)[:1200]
        out.append({
            "title": (w.get("title") or w.get("display_name") or "").strip(),
            "authors": authors,
            "year": w.get("publication_year"),
            "venue": loc,
            "doi": (w.get("doi") or "").replace("https://doi.org/", "") or None,
            "url": w.get("doi") or w.get("landing_page_url"),
            "abstract": abstract,
            "source": "OpenAlex",
            "cited_by": (w.get("cited_by_count") or 0),
            "open_access": True,
            "open_access_url": ((w.get("best_oa_location") or {}).get("landing_page_url") or (w.get("best_oa_location") or {}).get("pdf_url")),
        })
    return [x for x in out if x["title"]]


def search_crossref(query: str, rows: int = 6) -> list[dict[str, Any]]:
    url = "https://api.crossref.org/works?query=" + urllib.parse.quote(query) + f"&rows={rows}&select=title,author,DOI,published,container-title,abstract,URL"
    data = _get_json(url)
    if not data:
        return []
    out = []
    for w in (data.get("message") or {}).get("items", []):
        authors = [f"{a.get('given','')} {a.get('family','')}".strip() for a in (w.get("author") or [])[:6]]
        date = ((w.get("published") or {}).get("date-parts") or [[None]])[0]
        out.append({
            "title": (w.get("title") or [""])[0].strip(),
            "authors": [a for a in authors if a],
            "year": date[0] if date else None,
            "venue": (w.get("container-title") or [None])[0],
            "doi": w.get("DOI"),
            "url": w.get("URL") or (f"https://doi.org/{w.get('DOI')}" if w.get("DOI") else None),
            "abstract": (w.get("abstract") or "")[:1200],
            "source": "Crossref",
        })
    return [x for x in out if x["title"]]


def crossref_metadata(doi: str) -> dict[str, Any] | None:
    url = "https://api.crossref.org/works/" + urllib.parse.quote(doi.strip(), safe="/")
    data = _get_json(url)
    if not data or "message" not in data:
        return None
    w = data["message"]
    date = ((w.get("published") or {}).get("date-parts") or [[None]])[0]
    return {
        "title": (w.get("title") or [""])[0].strip(),
        "authors": [f"{a.get('given','')} {a.get('family','')}".strip() for a in (w.get("author") or [])[:8]],
        "year": date[0] if date else None,
        "venue": (w.get("container-title") or [None])[0],
        "doi": w.get("DOI"),
        "url": w.get("URL"),
    }


def repo_research_query(repo: dict[str, Any] | None) -> str:
    """Build a concise literature query from repository README and detected artifacts."""
    if not repo:
        return ""
    summary = str(repo.get("research_summary") or "")
    detected = repo.get("detected") or {}
    concepts = []
    for group in ("models", "datasets", "metrics"):
        concepts.extend(str(x) for x in detected.get(group, [])[:4])
    repo_url = str(repo.get("repo_url") or "")
    repo_name = repo_url.rstrip("/").split("/")[-1].removesuffix(".git").replace("-", " ").replace("_", " ")
    tokens = re.findall(r"[A-Za-z][A-Za-z0-9-]{2,}", summary)
    keywords: list[str] = []
    for token in tokens:
        low = token.lower()
        if low not in REPO_QUERY_STOP and low not in {x.lower() for x in keywords}:
            keywords.append(token)
        if len(keywords) >= 10:
            break
    parts = [repo_name, *concepts[:6], *keywords]
    return " ".join(dict.fromkeys(x.strip() for x in parts if x.strip()))[:240]


def search_research_news(query: str, max_results: int = 8) -> list[dict[str, Any]]:
    """Find recent news articles through GDELT DOC 2.0's JSON article-list mode."""
    params = urllib.parse.urlencode({
        "query": query[:180],
        "mode": "ArtList",
        "format": "json",
        "sort": "DateDesc",
        "timespan": "30d",
        "maxrecords": str(max(1, min(max_results, 20))),
    })
    data = _get_json(f"https://api.gdeltproject.org/api/v2/doc/doc?{params}", timeout=15)
    if not data:
        return []
    articles = data.get("articles") or data.get("results") or []
    news = []
    for article in articles[:max_results]:
        if not isinstance(article, dict):
            continue
        title = str(article.get("title") or "").strip()
        url = str(article.get("url") or "").strip()
        if not title or not url:
            continue
        news.append({
            "title": title[:300],
            "url": url,
            "published_at": article.get("seendate") or article.get("date") or None,
            "source": "GDELT",
            "domain": article.get("domain") or article.get("sourceCommonName") or "",
            "language": article.get("language") or "",
        })
    return news


def broad_literature_check(query: str, max_results: int = 8) -> dict[str, Any]:
    """Search open scholarly APIs and recent news in parallel."""
    sources: list[dict[str, Any]] = []
    news: list[dict[str, Any]] = []
    errors: list[str] = []
    jobs = {
        "OpenAlex": lambda: search_openalex(query, max_results),
        "Crossref": lambda: search_crossref(query, max_results),
        "arXiv": lambda: search_arxiv(query, max_results),
        "GDELT news": lambda: search_research_news(query, min(max_results, 8)),
    }
    with ThreadPoolExecutor(max_workers=4, thread_name_prefix="atlas-search") as pool:
        futures = {pool.submit(fn): name for name, fn in jobs.items()}
        for future in as_completed(futures):
            name = futures[future]
            try:
                items = future.result() or []
                if name == "GDELT news":
                    news.extend(items)
                else:
                    sources.extend(items)
            except Exception as e:
                errors.append(f"{name}: {e}")
    # dedup by normalized title
    seen = set(); works = []
    for w in sources:
        key = " ".join(w["title"].lower().split())
        if key in seen:
            continue
        seen.add(key); works.append(w)
    return {
        "query": query,
        "works": works[:max_results * 2],
        "news": news[:max_results],
        "sources_queried": ["OpenAlex", "Crossref", "arXiv"],
        "news_sources_queried": ["GDELT DOC 2.0"],
        "errors": errors,
    }


def overlap_score(candidate_text: str, works: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Heuristic term overlap between a novelty candidate and external literature."""
    terms = {w.lower() for w in candidate_text.split() if len(w) > 3 and w.lower() not in TERM_STOP}
    ranked = []
    for w in works:
        blob = (w.get("title", "") + " " + (w.get("abstract") or "")).lower()
        hits = sorted({t for t in terms if t in blob})
        score = round(len(hits) / max(len(terms), 1), 2)
        ranked.append({**w, "overlap": score, "matching_terms": hits[:8]})
    ranked.sort(key=lambda x: x["overlap"], reverse=True)
    return ranked[:6]
