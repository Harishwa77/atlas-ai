from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from typing import Any


def gemini_config() -> dict[str, Any]:
    key = (
        os.getenv("GEMINI_API_KEY")
        or os.getenv("GOOGLE_API_KEY")
        or os.getenv("ATLAS_GEMINI_API_KEY")
        or ""
    ).strip()
    model = (os.getenv("GEMINI_MODEL") or "gemini-2.5-flash").strip()
    base = (os.getenv("GEMINI_BASE_URL") or "https://generativelanguage.googleapis.com/v1beta").rstrip("/")
    return {"enabled": bool(key), "model": model, "base_url": base, "api_key": key}


CHAT_SYSTEM = (
    "You are ATLAS, an evidence-grounded research assistant helping a researcher compare "
    "research papers with a code project and publish a paper.\n"
    "Rules:\n"
    "1. Answer ONLY from the provided project evidence/context. Cite locators such as 'p.2', "
    "'file.py:12', or paper titles when you make a claim.\n"
    "2. Never fabricate experimental results, citations, code, or novelty claims. If evidence is "
    "missing, say so explicitly and mark it as a TODO.\n"
    "3. Novelty is only potential/relative to the provided corpus and any listed external works; "
    "always say it requires broader validation.\n"
    "4. Be concrete and useful: summaries, Implemented vs Missing, innovation candidates, "
    "related-work positioning, experiment plans, and paper-writing help.\n"
    "5. Use concise Markdown with bullet points when helpful."
)


def _call_model(cfg: dict[str, Any], model: str, contents: list[dict[str, Any]], timeout: int = 60) -> dict[str, Any]:
    url = f"{cfg['base_url']}/models/{model}:generateContent?key={cfg['api_key']}"
    payload = {
        "system_instruction": {"parts": [{"text": CHAT_SYSTEM}]},
        "contents": contents,
        "generationConfig": {"temperature": 0.3, "maxOutputTokens": 2048},
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="ignore"))


def _extract_text(data: dict[str, Any]) -> str:
    parts = []
    for cand in data.get("candidates") or []:
        for part in ((cand.get("content") or {}).get("parts") or []):
            if part.get("text"):
                parts.append(part["text"])
    return "\n".join(parts).strip()


def chat_with_gemini(
    history: list[dict[str, Any]],
    user_message: str,
    context: str = "",
    timeout: int = 60,
) -> dict[str, Any]:
    """Call Google Gemini generateContent. Returns {ok, reply, model, error}."""
    cfg = gemini_config()
    if not cfg["enabled"]:
        return {"ok": False, "error": "GEMINI_API_KEY is not set. Paste your key in .env and restart the backend."}

    contents: list[dict[str, Any]] = []
    if context:
        contents.append({"role": "user", "parts": [{"text": "PROJECT EVIDENCE CONTEXT:\n" + context}]})
        contents.append({"role": "model", "parts": [{"text": "Understood. I will ground all answers in this evidence and cite locators."}]})
    for msg in history[-12:]:
        role = "model" if msg.get("role") == "assistant" else "user"
        text = str(msg.get("content") or "").strip()
        if text:
            contents.append({"role": role, "parts": [{"text": text[:4000]}]})
    contents.append({"role": "user", "parts": [{"text": user_message[:8000]}]})

    models = [cfg["model"]]
    if cfg["model"] != "gemini-2.0-flash":
        models.append("gemini-2.0-flash")
    last_error = ""
    for model in models:
        try:
            data = _call_model(cfg, model, contents, timeout=timeout)
            reply = _extract_text(data)
            if reply:
                return {"ok": True, "reply": reply, "model": model}
            last_error = "Gemini returned no text (check safety settings or quota)."
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", errors="ignore")[:600]
            last_error = f"Gemini HTTP {e.code}: {body}"
            if e.code == 404:
                continue  # try fallback model name
            break
        except Exception as e:
            last_error = f"Gemini request failed: {e}"
            break
    return {"ok": False, "error": last_error or "Gemini request failed."}
