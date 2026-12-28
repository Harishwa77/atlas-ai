from __future__ import annotations

import json
import os
import urllib.request
from typing import Any


def llm_config() -> dict[str, Any]:
    base = os.getenv("ATLAS_LLM_BASE_URL") or os.getenv("OPENAI_BASE_URL")
    key = os.getenv("ATLAS_LLM_API_KEY") or os.getenv("OPENAI_API_KEY")
    model = os.getenv("ATLAS_LLM_MODEL") or "gpt-4o-mini"
    return {"base_url": (base or "").rstrip("/"), "api_key": key or "", "model": model, "enabled": bool(base and key)}


def call_llm(system: str, user: str, timeout: int = 45) -> dict[str, Any] | None:
    """OpenAI-compatible chat completions call with JSON output. Returns None if unconfigured or failed."""
    cfg = llm_config()
    if not cfg["enabled"]:
        return None
    url = cfg["base_url"] + "/chat/completions"
    payload = {
        "model": cfg["model"],
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
        "response_format": {"type": "json_object"},
        "temperature": 0.1,
    }
    body = json.dumps(payload).encode("utf-8")
    headers = {"Content-Type": "application/json", "Authorization": f"Bearer {cfg['api_key']}"}
    try:
        req = urllib.request.Request(url, data=body, headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        content = (data.get("choices") or [{}])[0].get("message", {}).get("content") or "{}"
        return json.loads(content)
    except Exception:
        return None


def llm_extract_paper(text: str, title: str | None = None) -> dict[str, Any] | None:
    system = (
        "You are a careful research-paper extraction assistant. Return ONLY JSON with keys: "
        "title, problem, methods (list), datasets (list), metrics (list), baselines (list), "
        "reported_results (list of {metric,value}), limitations (list), claims (list of short strings), "
        "evidence (list of {snippet,label}) quoting the provided text verbatim. "
        "Never invent facts; omit unknown fields or use empty lists."
    )
    user = f"Title hint: {title or 'none'}\n\nPaper text:\n{text[:12000]}"
    return call_llm(system, user)


def llm_compare(paper_summaries: list[dict[str, Any]], repo_facts: dict[str, Any] | None) -> dict[str, Any] | None:
    system = (
        "You are a rigorous research-vs-code comparison assistant. Return ONLY JSON with keys: "
        "alignment (list of {paper,category,item,status,confidence,rationale,paper_quote,code_ref}); "
        "status must be one of Implemented, Partial, Missing, Different, Unclear and every row must cite "
        "a paper_quote or code_ref. gaps (list of {priority,title,why_it_matters,suggested_action}); "
        "novelty_candidates (list of {title,type,confidence,status,description,validation_needed}); "
        "roadmap (list of {priority,goal,action,success_criteria}). "
        "Label novelty as potentially_novel_in_provided_corpus. Never fabricate code evidence or results."
    )
    user = json.dumps({"papers": paper_summaries, "repo": repo_facts}, ensure_ascii=False)[:16000]
    return call_llm(system, user)
