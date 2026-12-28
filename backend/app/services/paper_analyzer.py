from __future__ import annotations

import re
from typing import Any

STOPWORDS = {
    "the","a","an","and","or","to","of","for","on","in","with","by","is","are","be","this","that","we","our","it","as","from",
    "using","use","based","paper","project","show","shows","into","can"
}
METHOD_TERMS = [
    "graph neural network","gnn","gcn","graphsage","gat","transformer","cnn","rnn","lstm","retrieval","agent","llm","diffusion",
    "classifier","regression","encoder","decoder",
]
DATASET_TERMS = ["cora","citeseer","pubmed","mnist","cifar","imagenet","squad","glue","custom dataset"]
METRIC_TERMS = ["accuracy","f1","precision","recall","bleu","rouge","rmse","mae","auc","latency","throughput"]
BASELINE_TERMS = ["gcn","baseline","svm","random forest","bert","resnet","mlp","logistic regression"]
RESULT_PATTERN = re.compile(
    r"\b(accuracy|f1|precision|recall|bleu|rouge|auc|rmse|mae|latency)\b[^0-9%]{0,45}(\d{1,3}(?:\.\d+)?\s*%?)",
    re.I,
)


def _find_terms(text: str, terms: list[str]) -> list[str]:
    low = text.lower()
    found = []
    for t in terms:
        if re.search(rf"\b{re.escape(t.lower())}\b", low):
            found.append(t.upper() if len(t) <= 4 else t)
    seen = set()
    out = []
    for x in found:
        k = x.lower()
        if k not in seen:
            seen.add(k)
            out.append(x)
    return out


def _keywords(text: str) -> set[str]:
    words = re.findall(r"[a-zA-Z][a-zA-Z0-9_-]{2,}", text.lower())
    return {w for w in words if w not in STOPWORDS}


def _locator_for(term: str, page_texts: list[str] | None, title: str) -> str:
    if page_texts:
        for pno, text in enumerate(page_texts, start=1):
            if re.search(rf"\b{re.escape(term.lower())}\b", (text or "").lower()):
                return f"p.{pno}"
        return "abstract/text"
    return f"{title} :: abstract/text"


def _sentences(text: str) -> list[str]:
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+", text.replace("\n", " ")) if s.strip()]


def analyze_paper(
    text: str,
    title: str | None = None,
    source: str | None = None,
    page_texts: list[str] | None = None,
    sections: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    clean = (text or "").strip()
    title = (title or "").strip() or (clean.splitlines()[0][:120].strip() if clean else "Untitled paper")
    methods = _find_terms(clean, METHOD_TERMS)
    datasets = _find_terms(clean, DATASET_TERMS)
    metrics = _find_terms(clean, METRIC_TERMS)
    baselines = _find_terms(clean, BASELINE_TERMS)

    sentences = _sentences(clean) if clean else []
    claim_like = []
    evidence: list[dict[str, Any]] = []
    for s in sentences:
        sl = s.lower()
        if any(v in sl for v in ["propose", "improve", "outperform", "achieve", "show", "reduce", "increase", "novel"]):
            snippet = s[:300]
            claim_like.append(snippet)
            locator = _locator_for(snippet.split()[0] if snippet else "", page_texts, title)
            evidence.append({"kind": "paper_quote", "locator": locator, "snippet": snippet, "label": "claim"})
        if len(claim_like) >= 6:
            break
    if not claim_like and clean:
        snippet = clean[:240]
        claim_like = [snippet]
        evidence = [{"kind": "paper_quote", "locator": _locator_for("", page_texts, title), "snippet": snippet, "label": "claim"}]

    # ensure every detected key term has a page-level citation
    for kind, terms in [("method", methods), ("dataset", datasets), ("metric", metrics), ("baseline", baselines)]:
        for term in terms:
            evidence.append({
                "kind": "paper_term",
                "locator": _locator_for(term, page_texts, title),
                "snippet": f"Detected {kind} term: {term}",
                "label": f"{kind}:{term}",
            })

    # reported numeric results
    reported_results = []
    for m in RESULT_PATTERN.finditer(clean):
        metric_name, value = m.group(1).strip(), m.group(2).strip()
        reported_results.append({"metric": metric_name, "value": value})
        if len(reported_results) >= 10:
            break

    limitations = []
    for s in sentences:
        sl = s.lower()
        if any(v in sl for v in ["limit", "future work", "however", "challeng", "does not"]):
            limitations.append(s[:240])
        if len(limitations) >= 4:
            break

    return {
        "title": title,
        "source": source,
        "summary": {
            "problem": claim_like[0][:200] if claim_like else "Not stated clearly in provided text.",
            "methods": methods,
            "datasets": datasets,
            "metrics": metrics,
            "baselines": baselines,
            "reported_claims": claim_like,
            "reported_results": reported_results,
            "limitations": limitations,
            "sections": sections or [],
            "keywords": sorted(list(_keywords(clean)))[:40],
        },
        "evidence": evidence[:60],
        "analysis_note": "Heuristic extraction from paper text/metadata (no external LLM). Page-level citations included when PDF text is parsed.",
    }
