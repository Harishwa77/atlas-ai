from __future__ import annotations

import csv
import hashlib
import io
import json
import os
import re
import uuid
import zipfile
from datetime import datetime, timezone
from typing import Any

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi import Depends, FastAPI, File, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse, Response
from pydantic import BaseModel, Field

from .services.arxiv import fetch_arxiv
from .services.auth import api_token, check_auth, new_share_id
from .services.bibtex import build_bibtex
from .services.comparison import compare_project
from .services.draft_export import docx_draft, latex_draft, markdown_draft, zip_bundle
from .services.env import load_env_files
from .services.gemini import chat_with_gemini, gemini_config
from .services.jobs import submit_job
from .services.llm import llm_compare, llm_config, llm_extract_paper
from .services.literature_search import broad_literature_check, crossref_metadata, overlap_score, repo_research_query
from .services.ocr import ocr_available, ocr_pdf
from .services.paper_analyzer import analyze_paper
from .services.pdf_parser import extract_pdf_text
from .services.repo_analyzer import analyze_github_repo, analyze_zip_upload
from .services.storage import backend_name, load_state, save_state

load_env_files()

PRIVATE_KEY = Ed25519PrivateKey.generate()
VERSION = "0.7.0"
MAX_PAPER_BYTES = 25 * 1024 * 1024  # 25 MB
MAX_ZIP_BYTES = 60 * 1024 * 1024  # 60 MB


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:10]}"


class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    domain: str = "AI/ML"
    target_venue: str | None = None
    research_question: str | None = None


class PaperImport(BaseModel):
    title: str | None = None
    url: str | None = None
    doi: str | None = None
    text: str = ""
    notes: str | None = None
    use_llm: bool = True


class RepoConnect(BaseModel):
    repo_url: str


class AnalysisOptions(BaseModel):
    use_llm: bool = True


class DemoExperiment(BaseModel):
    benchmark: str = "Cora"
    seeds: list[int] = Field(default_factory=lambda: [41, 42, 43])
    execute_real: bool = False


class LiteratureCheckRequest(BaseModel):
    query: str | None = None
    max_results: int = Field(default=8, ge=1, le=20)
    async_mode: bool = False


class ReviewCreate(BaseModel):
    item_type: str = Field(pattern="^(gap|novelty|alignment|evidence)$")
    item_key: str = Field(min_length=1, max_length=240)
    decision: str = Field(pattern="^(accept|reject|defer|needs_evidence)$")
    note: str | None = None


class ResultsImport(BaseModel):
    source: str = "pasted results"
    results: list[dict[str, Any]] = Field(default_factory=list, max_length=200)


class AgentInvokeRequest(BaseModel):
    task: str = Field(min_length=1)
    project_id: str | None = None
    query: str | None = None
    use_llm: bool = True


class ChatMessage(BaseModel):
    message: str = Field(min_length=1, max_length=8000)
    use_context: bool = True


state: dict[str, Any] = load_state()
state.setdefault("projects", {})
state.setdefault("papers", {})
state.setdefault("experiments", {})
state.setdefault("evidence", {})
state.setdefault("shares", {})
state.setdefault("jobs", {})
state.setdefault("reviews", {})
state.setdefault("chats", {})


def persist() -> None:
    save_state(state)


PUBLIC_PATHS = {
    "/health",
    "/api/v1/health",
    "/api/v1/capabilities",
    "/.well-known/agent-card.json",
    "/agent-manifest.json",
}


async def guard(request: Request) -> None:
    """Optional API-token auth; share links and discovery surfaces remain public."""
    path = request.url.path
    if path in PUBLIC_PATHS or path.startswith("/api/v1/shares/"):
        return
    check_auth(request)


app = FastAPI(title="ATLAS Research-to-Paper Platform", version=VERSION, dependencies=[Depends(guard)])
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000", "http://localhost:3005", "http://127.0.0.1:3005", "*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health", include_in_schema=False)
@app.get("/api/v1/health")
async def health():
    return {"status": "ok", "service": "atlas-backend", "version": VERSION, "timestamp": utc_now()}


@app.get("/api/v1/capabilities")
def capabilities():
    cfg = llm_config()
    return {
        "version": VERSION,
        "storage": backend_name(),
        "auth_required": bool(api_token()),
        "llm": {"enabled": cfg["enabled"], "model": cfg["model"], "base_url": cfg["base_url"] or None},
        "gemini": {"enabled": gemini_config()["enabled"], "model": gemini_config()["model"]},
        "chat": {"provider": "Google Gemini" if gemini_config()["enabled"] else "local evidence fallback"},
        "ocr": {"available": ocr_available()},
        "exports": ["md", "tex", "bib", "docx", "zip"],
        "features": [
            "multi-pdf-upload", "ocr-fallback", "openai-compatible-llm", "github-static-analysis",
            "zip-project-upload", "evidence-inspector", "broad-literature-check", "review-workflow",
            "measured-results-upload", "bibtex", "latex-docx-zip-export", "share-links",
            "background-jobs", "agent-interop", "optional-postgres", "gemini-research-chat",
            "automatic-open-literature-and-news", "repository-publication-review",
        ],
    }


@app.get("/api/v1/overview")
def overview():
    projects = list(state["projects"].values())
    papers = list(state["papers"].values())
    return {
        "projects": len(projects),
        "papers": len(papers),
        "experiments": len(state["experiments"]),
        "evidence_records": len(state["evidence"]),
        "jobs": len(state.get("jobs", {})),
        "shares": len(state.get("shares", {})),
        "storage": backend_name(),
        "llm_enabled": llm_config()["enabled"],
        "capability": "evidence-backed research-to-paper intelligence",
    }


@app.post("/api/v1/projects")
def create_project(payload: ProjectCreate):
    project_id = new_id("prj")
    project = {
        "id": project_id,
        "name": payload.name.strip(),
        "domain": payload.domain,
        "target_venue": payload.target_venue,
        "research_question": payload.research_question,
        "created_at": utc_now(),
        "updated_at": utc_now(),
        "paper_ids": [],
        "repo_analysis": None,
        "analysis": None,
        "paper_draft": None,
        "literature_check": None,
        "measured_results": [],
        "reviews": [],
        "share_id": None,
    }
    state["projects"][project_id] = project
    persist()
    return project


@app.get("/api/v1/projects")
def list_projects():
    return sorted(state["projects"].values(), key=lambda p: p["created_at"], reverse=True)


def get_project_or_404(project_id: str) -> dict[str, Any]:
    project = state["projects"].get(project_id)
    if not project:
        raise HTTPException(404, "Project not found")
    return project


def project_view(project: dict[str, Any]) -> dict[str, Any]:
    papers = [state["papers"][pid] for pid in project.get("paper_ids", []) if pid in state["papers"]]
    return {
        **project,
        "papers": papers,
        "reviews": list(state.get("reviews", {}).get(project["id"], [])),
        "share_url": f"/api/v1/shares/{project['share_id']}" if project.get("share_id") else None,
    }


@app.get("/api/v1/projects/{project_id}")
def get_project(project_id: str):
    return project_view(get_project_or_404(project_id))


@app.delete("/api/v1/projects/{project_id}")
def delete_project(project_id: str):
    get_project_or_404(project_id)
    for pid in state["projects"][project_id].get("paper_ids", []):
        state["papers"].pop(pid, None)
    for sid, s in list(state.get("shares", {}).items()):
        if s.get("project_id") == project_id:
            state["shares"].pop(sid, None)
    state.get("reviews", {}).pop(project_id, None)
    state.get("chats", {}).pop(project_id, None)
    state["projects"].pop(project_id, None)
    persist()
    return {"deleted": True, "project_id": project_id}


def _as_list(value: Any, limit: int = 40) -> list[str]:
    if not value:
        return []
    if isinstance(value, str):
        return [value.strip()[:240]] if value.strip() else []
    if isinstance(value, list):
        out = []
        for item in value[:limit]:
            if isinstance(item, str) and item.strip():
                out.append(item.strip()[:240])
            elif isinstance(item, dict) and (item.get("metric") or item.get("value")):
                out.append(f"{item.get('metric','?')}: {item.get('value','?')}")
        return out
    return []


def _locator_in_pages(snippet: str, page_texts: list[str] | None, fallback: str = "llm extraction") -> str:
    if page_texts and snippet:
        probe = snippet.lower()[:60]
        for pno, text in enumerate(page_texts, start=1):
            if probe and probe in (text or "").lower():
                return f"p.{pno}"
    return fallback


def _analyze_paper_enhanced(
    text: str,
    title: str | None = None,
    source: str | None = None,
    page_texts: list[str] | None = None,
    sections: list[dict[str, Any]] | None = None,
    use_llm: bool = True,
) -> dict[str, Any]:
    base = analyze_paper(text=text, title=title, source=source, page_texts=page_texts, sections=sections)
    if not use_llm or not llm_config()["enabled"]:
        return base
    out = llm_extract_paper(text[:12000], title or base["title"])
    if not isinstance(out, dict) or not out:
        base["analysis_note"] = (base.get("analysis_note") or "") + " LLM was configured but returned no usable extraction."
        return base

    s = base["summary"]
    for src_key, dst_key in [
        ("problem", "problem"), ("methods", "methods"), ("datasets", "datasets"),
        ("metrics", "metrics"), ("baselines", "baselines"), ("limitations", "limitations"),
    ]:
        vals = _as_list(out.get(src_key))
        if vals:
            if dst_key == "problem":
                s["problem"] = vals[0]
            else:
                s[dst_key] = sorted(set(s.get(dst_key, []) + vals))
    if isinstance(out.get("reported_results"), list):
        verified = []
        low_text = text.lower()
        for r in out["reported_results"][:12]:
            if not isinstance(r, dict):
                continue
            val = str(r.get("value") or "").strip()
            if val and val.lower() in low_text:
                verified.append({"metric": str(r.get("metric") or "metric"), "value": val})
        if verified:
            s["reported_results"] = verified
    claims = _as_list(out.get("claims"), 8)
    if claims:
        s["reported_claims"] = claims
    verified_evidence = []
    for e in (out.get("evidence") or [])[:20]:
        if not isinstance(e, dict):
            continue
        snippet = str(e.get("snippet") or "").strip()
        if not snippet or snippet[:40].lower() not in text.lower():
            continue  # never accept unverifiable quotes
        verified_evidence.append({
            "kind": "llm_quote",
            "locator": _locator_in_pages(snippet, page_texts),
            "snippet": snippet[:400],
            "label": str(e.get("label") or "llm_claim")[:120],
        })
    if verified_evidence:
        base["evidence"] = (verified_evidence + base.get("evidence", []))[:70]
    base["analysis_engine"] = "llm+heuristic"
    base["analysis_note"] = "LLM-assisted extraction (OpenAI-compatible); LLM quotes/values verified against source text, with heuristic fallback."
    return base


def _enrich_from_arxiv(url: str | None, doi: str | None, title: str | None, text: str) -> tuple[str | None, str, dict[str, Any] | None, dict[str, Any] | None]:
    meta = None
    crossref = None
    merged_text = text or ""
    final_title = title
    if url and "arxiv.org" in url.lower():
        meta = fetch_arxiv(url)
    if doi:
        crossref = crossref_metadata(doi)
    if meta:
        final_title = final_title or meta.get("title")
        abstract = meta.get("abstract") or ""
        if abstract and abstract.lower() not in merged_text.lower():
            merged_text = (merged_text + "\n\n" + "Abstract: " + abstract).strip()
    if crossref and not final_title:
        final_title = crossref.get("title")
    return final_title, merged_text, meta, crossref


@app.post("/api/v1/projects/{project_id}/papers/import")
def import_paper(project_id: str, payload: PaperImport):
    project = get_project_or_404(project_id)
    if not (payload.text.strip() or payload.title or payload.url or payload.doi):
        raise HTTPException(400, "Provide at least title, URL/DOI, or paper text")
    paper_id = new_id("pap")
    text = payload.text.strip()
    final_title, enriched_text, arxiv_meta, crossref_meta = _enrich_from_arxiv(payload.url, payload.doi, payload.title, text)
    if not enriched_text:
        enriched_text = "\n".join([x for x in [final_title, payload.url, payload.doi, payload.notes] if x])
    analysis = _analyze_paper_enhanced(text=enriched_text, title=final_title, source=payload.url or payload.doi, use_llm=payload.use_llm)
    paper = {
        "id": paper_id,
        "project_id": project_id,
        "title": analysis["title"],
        "url": payload.url,
        "doi": payload.doi,
        "authors": (arxiv_meta or {}).get("authors") or (crossref_meta or {}).get("authors") or [],
        "year": (arxiv_meta or {}).get("published", "")[:4] or (crossref_meta or {}).get("year"),
        "notes": payload.notes,
        "text_excerpt": enriched_text[:8000],
        "created_at": utc_now(),
        "arxiv": arxiv_meta,
        "crossref": crossref_meta,
        **analysis,
    }
    if arxiv_meta:
        paper["analysis_note"] = "Metadata/abstract auto-fetched from arXiv; full PDF text not parsed."
    state["papers"][paper_id] = paper
    project.setdefault("paper_ids", []).append(paper_id)
    project["updated_at"] = utc_now()
    project["analysis"] = None
    project["paper_draft"] = None
    persist()
    return paper


def _create_paper_from_upload(
    project: dict[str, Any],
    filename: str,
    content: bytes,
    title: str | None = None,
    use_ocr: bool = False,
    use_llm: bool = True,
) -> dict[str, Any]:
    if not content:
        raise HTTPException(400, f"Empty file: {filename}")
    if len(content) > MAX_PAPER_BYTES:
        raise HTTPException(413, f"File too large (max 25 MB): {filename}")

    name = (filename or "paper").lower()
    text = ""
    page_texts: list[str] | None = None
    sections: list[dict[str, Any]] | None = None
    pdf_meta: dict[str, Any] | None = None
    extraction_note = None
    ocr_used = False

    if name.endswith(".pdf"):
        try:
            pdf_meta = extract_pdf_text(content)
            text = pdf_meta["text"]
            page_texts = pdf_meta["page_texts"]
            sections = pdf_meta["sections"]
            if pdf_meta["scanned_or_image_only"] and use_ocr:
                ocr_result = ocr_pdf(content)
                if ocr_result.get("ok"):
                    text = ocr_result["text"]
                    page_texts = ocr_result["page_texts"]
                    ocr_used = True
                    extraction_note = f"OCR (Tesseract) recovered text from {len(page_texts)} page(s)."
                else:
                    extraction_note = f"OCR unavailable/failed: {ocr_result.get('reason')}"
            elif pdf_meta["scanned_or_image_only"]:
                extraction_note = (
                    "This PDF appears to be scanned/image-only (little extractable text). "
                    "Enable OCR (if installed) or paste the abstract/method text for better analysis."
                )
            else:
                extraction_note = (
                    f"PDF text extracted via {pdf_meta['engine']}: "
                    f"{pdf_meta['extracted_pages']}/{pdf_meta['total_pages']} pages, "
                    f"{len(sections)} section heading(s); page-level citations enabled."
                )
        except ValueError as e:
            extraction_note = f"PDF parsing failed ({e}). Used filename/metadata only."
    else:
        try:
            text = content.decode("utf-8", errors="ignore")
        except Exception:
            text = ""

    resolved_title = (title or "").strip() or (pdf_meta or {}).get("suggested_title") or filename or "Uploaded paper"
    if not text.strip():
        text = resolved_title
    analysis = _analyze_paper_enhanced(
        text=text, title=resolved_title, source=filename, page_texts=page_texts, sections=sections, use_llm=use_llm
    )
    identifiers = (pdf_meta or {}).get("identifiers") or {}
    arxiv_id = identifiers.get("arxiv_id")
    arxiv_meta = fetch_arxiv(arxiv_id) if arxiv_id else None
    paper_id = new_id("pap")
    paper = {
        "id": paper_id,
        "project_id": project["id"],
        "title": analysis["title"],
        "url": f"https://arxiv.org/abs/{arxiv_id}" if arxiv_id else None,
        "doi": identifiers.get("doi"),
        "authors": (arxiv_meta or {}).get("authors") or [],
        "year": (arxiv_meta or {}).get("published", "")[:4] or None,
        "filename": filename,
        "bytes": len(content),
        "sha256": hashlib.sha256(content).hexdigest(),
        "text_excerpt": text[:12000],
        "created_at": utc_now(),
        "arxiv": arxiv_meta,
        "pdf": {
            "total_pages": (pdf_meta or {}).get("total_pages"),
            "extracted_pages": (pdf_meta or {}).get("extracted_pages"),
            "char_count": (pdf_meta or {}).get("char_count"),
            "engine": "tesseract-ocr" if ocr_used else (pdf_meta or {}).get("engine"),
            "ocr_used": ocr_used,
            "scanned_or_image_only": (pdf_meta or {}).get("scanned_or_image_only"),
            "identifiers": identifiers,
        } if pdf_meta else None,
        **analysis,
    }
    if extraction_note:
        paper["analysis_note"] = extraction_note
    state["papers"][paper_id] = paper
    project.setdefault("paper_ids", []).append(paper_id)
    project["updated_at"] = utc_now()
    project["analysis"] = None
    project["paper_draft"] = None
    return paper


@app.post("/api/v1/projects/{project_id}/papers/upload")
async def upload_paper(
    project_id: str,
    file: UploadFile = File(...),
    title: str | None = None,
    use_ocr: bool = False,
    use_llm: bool = True,
):
    project = get_project_or_404(project_id)
    content = await file.read()
    paper = _create_paper_from_upload(project, file.filename or "paper", content, title, use_ocr, use_llm)
    persist()
    return paper


@app.post("/api/v1/projects/{project_id}/papers/upload-many")
async def upload_many_papers(
    project_id: str,
    files: list[UploadFile] = File(...),
    use_ocr: bool = False,
    use_llm: bool = True,
):
    """Upload multiple research paper PDFs in one request."""
    project = get_project_or_404(project_id)
    if not files:
        raise HTTPException(400, "Select at least one file")
    created = []
    for f in files:
        content = await f.read()
        created.append(_create_paper_from_upload(project, f.filename or "paper", content, None, use_ocr, use_llm))
    persist()
    return {"uploaded": len(created), "papers": created}


@app.get("/api/v1/projects/{project_id}/papers")
def list_project_papers(project_id: str):
    return project_view(get_project_or_404(project_id))["papers"]


@app.delete("/api/v1/projects/{project_id}/papers/{paper_id}")
def delete_paper(project_id: str, paper_id: str):
    project = get_project_or_404(project_id)
    if paper_id not in project.get("paper_ids", []):
        raise HTTPException(404, "Paper not found in project")
    project["paper_ids"] = [pid for pid in project["paper_ids"] if pid != paper_id]
    state["papers"].pop(paper_id, None)
    project["analysis"] = None
    project["paper_draft"] = None
    project["updated_at"] = utc_now()
    persist()
    return {"deleted": True, "paper_id": paper_id}


@app.post("/api/v1/projects/{project_id}/repo/connect")
def connect_repo(project_id: str, payload: RepoConnect):
    project = get_project_or_404(project_id)
    try:
        analysis = analyze_github_repo(payload.repo_url.strip())
    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        raise HTTPException(500, f"Repo analysis failed: {e}")
    project["repo_analysis"] = analysis
    project["updated_at"] = utc_now()
    project["analysis"] = None
    project["paper_draft"] = None
    persist()
    return analysis


@app.post("/api/v1/projects/{project_id}/repo/upload-zip")
async def connect_repo_zip(project_id: str, file: UploadFile = File(...)):
    """Upload a project ZIP archive for static evidence-backed analysis."""
    project = get_project_or_404(project_id)
    content = await file.read()
    if not content:
        raise HTTPException(400, "Empty ZIP file")
    if len(content) > MAX_ZIP_BYTES:
        raise HTTPException(413, "ZIP too large (max 60 MB)")
    try:
        analysis = analyze_zip_upload(content, file.filename or "project.zip")
    except (ValueError, zipfile.BadZipFile) as e:
        raise HTTPException(400, f"Invalid ZIP: {e}")
    except Exception as e:
        raise HTTPException(500, f"ZIP analysis failed: {e}")
    project["repo_analysis"] = analysis
    project["updated_at"] = utc_now()
    project["analysis"] = None
    project["paper_draft"] = None
    persist()
    return analysis


def _merge_llm_comparison(comparison: dict[str, Any], papers: list[dict[str, Any]], repo: dict[str, Any] | None) -> dict[str, Any]:
    if not llm_config()["enabled"]:
        return comparison
    summaries = [{"title": p.get("title"), "summary": p.get("summary", {})} for p in papers]
    llm = llm_compare(summaries, repo)
    if not isinstance(llm, dict) or not llm:
        comparison["llm_note"] = "LLM configured but returned no usable comparison; heuristic results used."
        return comparison

    paper_text = " ".join((p.get("text_excerpt") or "") + " " + (p.get("title") or "") for p in papers).lower()
    repo_ev = (repo or {}).get("evidence", [])
    repo_locators = {e.get("locator") for e in repo_ev}
    repo_snippets = {(e.get("snippet") or "").lower() for e in repo_ev}

    llm_align = []
    for row in (llm.get("alignment") or [])[:40]:
        if not isinstance(row, dict):
            continue
        pq = str(row.get("paper_quote") or "").strip()
        cr = str(row.get("code_ref") or "").strip()
        p_ev = None
        c_ev = None
        if pq:
            if pq[:40].lower() in paper_text:
                p_ev = {"kind": "llm_paper_quote", "locator": "paper text", "snippet": pq[:300], "label": str(row.get("category") or "claim")}
        if cr and (cr in repo_locators or cr.lower() in repo_snippets):
            c_ev = next((e for e in repo_ev if e.get("locator") == cr or (e.get("snippet") or "").lower() == cr.lower()), None)
        if not p_ev and not c_ev:
            continue  # drop rows without verifiable evidence
        status = str(row.get("status") or "Unclear")
        if status not in {"Implemented", "Partial", "Missing", "Different", "Unclear"}:
            status = "Unclear"
        llm_align.append({
            "paper": str(row.get("paper") or (papers[0]["title"] if papers else "Paper")),
            "category": str(row.get("category") or "claim"),
            "item": str(row.get("item") or "unnamed"),
            "status": status,
            "confidence": 0.7,
            "paper_evidence": p_ev,
            "code_evidence": c_ev,
            "note": "LLM comparison; evidence verified against provided text/code.",
            "source": "llm",
        })

    def _norm_gap(g: dict[str, Any]) -> dict[str, Any] | None:
        title = str(g.get("title") or "").strip()
        if not title:
            return None
        return {
            "priority": str(g.get("priority") or "P1") if str(g.get("priority") or "P1") in {"P0", "P1", "P2"} else "P1",
            "title": title[:200],
            "why_it_matters": str(g.get("why_it_matters") or "")[:400],
            "suggested_action": str(g.get("suggested_action") or "")[:400],
            "evidence": [],
            "source": "llm",
        }

    def _norm_novelty(n: dict[str, Any]) -> dict[str, Any] | None:
        title = str(n.get("title") or "").strip()
        if not title:
            return None
        return {
            "title": title[:200],
            "type": str(n.get("type") or "method"),
            "confidence": 0.5,
            "status": "potentially_novel_in_provided_corpus",
            "description": str(n.get("description") or "")[:400],
            "validation_needed": str(n.get("validation_needed") or "Validate with broader literature and experiments.")[:400],
            "evidence": [],
            "source": "llm",
        }

    def _norm_roadmap(r: dict[str, Any]) -> dict[str, Any] | None:
        action = str(r.get("action") or "").strip()
        if not action:
            return None
        return {
            "id": f"L{len(comparison.get('roadmap', [])) + 1}",
            "priority": str(r.get("priority") or "P1"),
            "goal": str(r.get("goal") or action)[:200],
            "action": action[:400],
            "success_criteria": str(r.get("success_criteria") or "Evidence documented.")[:300],
            "source": "llm",
        }

    if llm_align:
        seen = {(r.get("paper"), r.get("item")) for r in llm_align}
        comparison["alignment"] = (llm_align + [r for r in comparison["alignment"] if (r.get("paper"), r.get("item")) not in seen])[:60]
    gaps = [x for x in (_norm_gap(g) for g in (llm.get("gaps") or [])[:10]) if x]
    if gaps:
        seen = {g["title"] for g in gaps}
        comparison["gaps"] = (gaps + [g for g in comparison["gaps"] if g["title"] not in seen])[:20]
    nov = [x for x in (_norm_novelty(n) for n in (llm.get("novelty_candidates") or [])[:8]) if x]
    if nov:
        seen = {n["title"] for n in nov}
        comparison["novelty_candidates"] = (nov + [n for n in comparison["novelty_candidates"] if n["title"] not in seen])[:12]
    road = [x for x in (_norm_roadmap(r) for r in (llm.get("roadmap") or [])[:6]) if x]
    if road:
        comparison["roadmap"] = (road + comparison["roadmap"])[:12]

    comparison["analysis_engine"] = "llm+heuristic"
    comparison["summary"] = {
        "implemented": sum(1 for a in comparison["alignment"] if a["status"] == "Implemented"),
        "partial": sum(1 for a in comparison["alignment"] if a["status"] == "Partial"),
        "missing": sum(1 for a in comparison["alignment"] if a["status"] == "Missing"),
        "unclear": sum(1 for a in comparison["alignment"] if a["status"] == "Unclear"),
        "evidence_count": len(repo_ev) + sum(len(p.get("evidence", [])) for p in papers),
    }
    return comparison


def compute_agent_trace(project: dict[str, Any], analysis: dict[str, Any]) -> list[dict[str, Any]]:
    papers = [state["papers"][pid] for pid in project.get("paper_ids", []) if pid in state["papers"]]
    repo = project.get("repo_analysis")
    engine = "LLM + heuristic" if analysis.get("analysis_engine") == "llm+heuristic" else "heuristic"
    trace = []
    trace.append({
        "agent": "Paper Ingestion Agent",
        "status": "done" if papers else "skipped",
        "message": f"Analyzed {len(papers)} paper(s) via {engine} extraction; page/quote citations attached.",
        "evidence_count": sum(len(p.get("evidence", [])) for p in papers),
    })
    trace.append({
        "agent": "Repo Analysis Agent",
        "status": "done" if repo else "skipped",
        "message": f"Scanned {repo.get('file_count', 0)} files from {repo.get('repo_url')}" if repo else "No repo connected.",
        "evidence_count": len((repo or {}).get("evidence", [])),
    })
    trace.append({"agent": "Alignment Agent", "status": "done", "message": f"Produced {len(analysis.get('alignment', []))} paper-vs-project alignment rows with evidence.", "evidence_count": len(analysis.get("alignment", []))})
    trace.append({"agent": "Novelty & Gap Agent", "status": "done", "message": f"Found {len(analysis.get('gaps', []))} gaps and {len(analysis.get('novelty_candidates', []))} novelty candidates (corpus-relative).", "evidence_count": len(analysis.get("gaps", [])) + len(analysis.get("novelty_candidates", []))})
    if project.get("literature_check"):
        lc = project["literature_check"]
        trace.append({"agent": "Broader Literature Agent", "status": "done", "message": f"Checked {len(lc.get('works', []))} external works across OpenAlex/Crossref/arXiv.", "evidence_count": len(lc.get("works", []))})
    if project.get("measured_results"):
        trace.append({"agent": "Results Evidence Agent", "status": "done", "message": f"Ingested {len(project['measured_results'])} measured result row(s).", "evidence_count": len(project["measured_results"])})
    trace.append({"agent": "Research Planner Agent", "status": "done", "message": f"Generated a {len(analysis.get('roadmap', []))}-step research roadmap.", "evidence_count": len(analysis.get("roadmap", []))})
    trace.append({"agent": "Paper Draft Agent", "status": "done", "message": "Generated an evidence-grounded draft with TODOs for missing results (no fabricated claims).", "evidence_count": 1})
    return trace


def build_executive_summary(project: dict[str, Any], analysis: dict[str, Any]) -> dict[str, Any]:
    """Plain-language summary of papers, implemented/missing items, innovations, and publishing steps."""
    papers = [state["papers"][pid] for pid in project.get("paper_ids", []) if pid in state["papers"]]
    repo = project.get("repo_analysis") or {}
    alignment = analysis.get("alignment") or []
    gaps = analysis.get("gaps") or []
    novelty = analysis.get("novelty_candidates") or []
    roadmap = analysis.get("roadmap") or []

    def _compact_row(a: dict[str, Any]) -> dict[str, Any]:
        return {
            "paper": a.get("paper"),
            "category": a.get("category"),
            "item": a.get("item"),
            "status": a.get("status"),
            "paper_evidence": a.get("paper_evidence"),
            "code_evidence": a.get("code_evidence"),
        }

    implemented = [_compact_row(a) for a in alignment if a.get("status") == "Implemented"]
    partial = [_compact_row(a) for a in alignment if a.get("status") == "Partial"]
    missing = [_compact_row(a) for a in alignment if a.get("status") in {"Missing", "Unclear", "Different"}]
    paper_summaries = []
    for p in papers:
        s = p.get("summary") or {}
        paper_summaries.append({
            "title": p.get("title"),
            "url": p.get("url"),
            "methods": s.get("methods", []),
            "datasets": s.get("datasets", []),
            "metrics": s.get("metrics", []),
            "reported_results": s.get("reported_results", [])[:5],
            "key_claims": s.get("reported_claims", [])[:3],
            "limitations": s.get("limitations", [])[:3],
        })
    repo_label = repo.get("repo_url") or "no connected repository"
    overview = (
        f"Analyzed {len(papers)} paper(s) against {repo_label}. "
        f"Evidence-backed alignment found {len(implemented)} implemented, {len(partial)} partial, "
        f"and {len(missing)} missing/unclear/different items; {len(gaps)} prioritized gaps and "
        f"{len(novelty)} potential (corpus-relative) innovation candidates. "
        f"Publication readiness: {(analysis.get('readiness') or {}).get('label', 'n/a')} "
        f"({(analysis.get('readiness') or {}).get('score', 0)}/100)."
    )
    return {
        "overview": overview,
        "papers": paper_summaries,
        "implemented": implemented[:20],
        "partial": partial[:20],
        "missing": missing[:20],
        "innovations": [
            {
                "title": n.get("title"),
                "type": n.get("type"),
                "status": n.get("status"),
                "description": n.get("description"),
                "validation_needed": n.get("validation_needed"),
                "external_overlap": n.get("external_overlap"),
                "closest_external_work": n.get("closest_external_work"),
            }
            for n in novelty[:12]
        ],
        "priority_gaps": [
            {"priority": g.get("priority"), "title": g.get("title"), "suggested_action": g.get("suggested_action")}
            for g in gaps[:10]
        ],
        "publishing_steps": [r.get("action") for r in roadmap[:6]],
        "readiness": analysis.get("readiness", {}),
        "note": "Heuristic/LLM-assisted static evidence summary. Novelty is potential within the provided corpus; validate against broader literature and measured experiments.",
    }


@app.post("/api/v1/projects/{project_id}/analyze")
def analyze_project(project_id: str, options: AnalysisOptions | None = None):
    project = get_project_or_404(project_id)
    papers = [state["papers"][pid] for pid in project.get("paper_ids", []) if pid in state["papers"]]
    if not papers and not project.get("repo_analysis"):
        raise HTTPException(400, "Add at least one paper or connect a GitHub repo before analysis")
    if project.get("repo_analysis") and not papers:
        inferred_query = repo_research_query(project.get("repo_analysis"))
        if inferred_query:
            try:
                _literature_check(project_id, inferred_query, 8)
            except Exception as e:
                project["literature_check"] = {
                    "query": inferred_query,
                    "works": [],
                    "news": [],
                    "sources_queried": [],
                    "errors": [f"Automatic literature/news check failed: {e}"],
                    "checked_at": utc_now(),
                }
    use_llm = True if options is None else options.use_llm
    comparison = compare_project({
        "papers": papers,
        "repo_analysis": project.get("repo_analysis"),
        "measured_results": project.get("measured_results", []),
    })
    if use_llm:
        comparison = _merge_llm_comparison(comparison, papers, project.get("repo_analysis"))
    else:
        comparison["analysis_engine"] = "heuristic"
    if project.get("literature_check"):
        _apply_literature_to_novelty(comparison, project["literature_check"])
    agent_trace = compute_agent_trace(project, comparison)
    final_analysis = {
        **comparison,
        "agent_trace": agent_trace,
        "generated_at": utc_now(),
        "paper_count": len(papers),
        "has_repo": bool(project.get("repo_analysis")),
    }
    final_analysis["executive_summary"] = build_executive_summary(project, final_analysis)
    project["analysis"] = final_analysis
    project["updated_at"] = utc_now()
    project["paper_draft"] = build_draft(project)
    persist()
    return final_analysis


@app.get("/api/v1/projects/{project_id}/analysis")
def get_analysis(project_id: str):
    project = get_project_or_404(project_id)
    if not project.get("analysis"):
        raise HTTPException(404, "Analysis not generated yet")
    return project["analysis"]


def bib_entries_for_project(project: dict[str, Any]) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    for pid in project.get("paper_ids", []):
        p = state["papers"].get(pid)
        if not p:
            continue
        arxiv = p.get("arxiv") or {}
        pdf = p.get("pdf") or {}
        ident = pdf.get("identifiers") or {}
        entries.append({
            "title": p.get("title"),
            "authors": p.get("authors") or arxiv.get("authors") or [],
            "year": p.get("year") or (arxiv.get("published") or "")[:4] or None,
            "doi": p.get("doi"),
            "url": p.get("url") or arxiv.get("url"),
            "arxiv_id": arxiv.get("arxiv_id") or ident.get("arxiv_id"),
        })
    lc = project.get("literature_check") or {}
    for w in lc.get("works", []):
        if w.get("title"):
            entries.append({
                "title": w.get("title"),
                "authors": w.get("authors") or [],
                "year": w.get("year") or (str(w.get("published", ""))[:4] if w.get("published") else None),
                "venue": w.get("venue"),
                "doi": w.get("doi"),
                "url": w.get("url"),
                "arxiv_id": w.get("arxiv_id"),
            })
    return entries


def _apply_literature_to_novelty(analysis: dict[str, Any], literature: dict[str, Any]) -> None:
    works = literature.get("works", [])
    for n in analysis.get("novelty_candidates", []):
        probe = f"{n.get('title','')} {n.get('description','')}"
        ranked = overlap_score(probe, works)
        n["external_overlap"] = ranked[0]["overlap"] if ranked else 0.0
        n["closest_external_work"] = ranked[0].get("title") if ranked else None
        n["external_literature_checked"] = True
        if ranked and ranked[0]["overlap"] >= 0.35:
            n["status"] = "overlaps_external_literature"
            n["validation_needed"] = (
                (n.get("validation_needed") or "") +
                f" High term overlap ({ranked[0]['overlap']}) with '{ranked[0]['title']}'; differentiate explicitly."
            )


def _literature_check(project_id: str, query: str | None = None, max_results: int = 8) -> dict[str, Any]:
    project = get_project_or_404(project_id)
    papers = [state["papers"][pid] for pid in project.get("paper_ids", []) if pid in state["papers"]]
    if not query:
        parts = [project.get("research_question") or "", project.get("name") or ""]
        summaries = [p.get("summary", {}) for p in papers]
        for s in summaries[:2]:
            parts.extend((s.get("methods") or [])[:3])
        repo_query = repo_research_query(project.get("repo_analysis"))
        if repo_query:
            parts.append(repo_query)
        query = " ".join(x for x in parts if x).strip()[:240] or project.get("name", "research")
    result = broad_literature_check(query, max_results)
    result["checked_at"] = utc_now()
    ranked = overlap_score(query, result["works"])
    result["ranked_works"] = ranked
    result["ranked_news"] = overlap_score(query, result.get("news", []))
    if project.get("analysis"):
        _apply_literature_to_novelty(project["analysis"], result)
        project["paper_draft"] = build_draft(project)
    project["literature_check"] = result
    project["updated_at"] = utc_now()
    persist()
    return result


@app.post("/api/v1/projects/{project_id}/literature-check")
def literature_check(project_id: str, payload: LiteratureCheckRequest | None = None):
    get_project_or_404(project_id)
    payload = payload or LiteratureCheckRequest()
    if payload.async_mode:
        return submit_job(state, "literature-check", lambda: _literature_check(project_id, payload.query, payload.max_results))
    return _literature_check(project_id, payload.query, payload.max_results)


@app.get("/api/v1/projects/{project_id}/literature-check")
def get_literature_check(project_id: str):
    project = get_project_or_404(project_id)
    if not project.get("literature_check"):
        raise HTTPException(404, "Literature check not run yet")
    return project["literature_check"]


@app.post("/api/v1/projects/{project_id}/analyze/async")
def analyze_project_async(project_id: str, options: AnalysisOptions | None = None):
    get_project_or_404(project_id)
    use_llm = True if options is None else options.use_llm
    return submit_job(state, "analyze", lambda: analyze_project(project_id, AnalysisOptions(use_llm=use_llm)))


@app.get("/api/v1/jobs")
def list_jobs():
    return sorted(state.get("jobs", {}).values(), key=lambda x: x["created_at"], reverse=True)[:50]


@app.get("/api/v1/jobs/{job_id}")
def get_job(job_id: str):
    job = (state.get("jobs") or {}).get(job_id)
    if not job:
        raise HTTPException(404, "Job not found")
    return job


def collect_evidence(project: dict[str, Any], query: str | None = None, kind: str | None = None, limit: int = 150) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []

    def add(ev: Any, source_type: str, source_id: str, source_title: str):
        if not isinstance(ev, dict):
            return
        items.append({
            "kind": ev.get("kind") or source_type,
            "locator": ev.get("locator") or "",
            "snippet": ev.get("snippet") or "",
            "label": ev.get("label") or "",
            "source_type": source_type,
            "source_id": source_id,
            "source_title": source_title,
        })

    for pid in project.get("paper_ids", []):
        p = state["papers"].get(pid)
        if not p:
            continue
        for ev in p.get("evidence", []):
            add(ev, "paper", pid, p.get("title") or "Paper")
    repo = project.get("repo_analysis") or {}
    for ev in repo.get("evidence", []):
        add(ev, "repo", project["id"], repo.get("repo_url") or "Repository")
    analysis = project.get("analysis") or {}
    for row in analysis.get("alignment", []):
        add(row.get("paper_evidence"), "paper_evidence", row.get("paper", ""), row.get("item", ""))
        add(row.get("code_evidence"), "code_evidence", row.get("paper", ""), row.get("item", ""))
    for r in project.get("measured_results", []):
        add(r.get("evidence"), "measured_result", r.get("id", ""), r.get("source", "Measured result"))

    seen = set(); dedup = []
    for e in items:
        key = (e["source_id"], e["locator"], e["snippet"][:120], e["label"])
        if key in seen:
            continue
        seen.add(key); dedup.append(e)
    if query:
        q = query.lower()
        dedup = [e for e in dedup if q in (e["snippet"] + " " + e["label"] + " " + e["locator"] + " " + e["source_title"]).lower()]
    if kind:
        dedup = [e for e in dedup if kind.lower() in e["kind"].lower()]
    state.setdefault("evidence", {})[project["id"]] = {"count": len(dedup), "updated_at": utc_now()}
    return dedup[:limit]


@app.get("/api/v1/projects/{project_id}/evidence")
def evidence_inspector(project_id: str, q: str | None = None, kind: str | None = None, limit: int = 150):
    return {"items": collect_evidence(get_project_or_404(project_id), q, kind, min(limit, 400))}


@app.post("/api/v1/projects/{project_id}/reviews")
def add_review(project_id: str, payload: ReviewCreate):
    get_project_or_404(project_id)
    record = {"id": new_id("rev"), **payload.model_dump(), "created_at": utc_now()}
    reviews = state.setdefault("reviews", {}).setdefault(project_id, [])
    reviews.append(record)
    project = get_project_or_404(project_id)
    project["paper_draft"] = build_draft(project)
    project["updated_at"] = utc_now()
    persist()
    return record


@app.get("/api/v1/projects/{project_id}/reviews")
def list_reviews(project_id: str):
    get_project_or_404(project_id)
    return state.get("reviews", {}).get(project_id, [])


@app.delete("/api/v1/projects/{project_id}/reviews/{review_id}")
def delete_review(project_id: str, review_id: str):
    get_project_or_404(project_id)
    reviews = state.setdefault("reviews", {}).setdefault(project_id, [])
    updated = [r for r in reviews if r.get("id") != review_id]
    if len(updated) == len(reviews):
        raise HTTPException(404, "Review not found")
    state["reviews"][project_id] = updated
    persist()
    return {"deleted": True, "review_id": review_id}


def _record_results(project: dict[str, Any], rows: list[dict[str, Any]], source: str) -> list[dict[str, Any]]:
    created = []
    for i, row in enumerate(rows[:200], start=1):
        if not isinstance(row, dict) or not row:
            continue
        record_id = new_id("res")
        rec = {
            "id": record_id,
            "source": source,
            "row": i,
            "fields": {str(k)[:80]: (str(v)[:300] if v is not None else "") for k, v in row.items()},
            "created_at": utc_now(),
            "evidence": {
                "kind": "measured_result",
                "locator": f"{source}#row{i}",
                "snippet": json.dumps(row, ensure_ascii=False, default=str)[:400],
                "label": "measured_result",
            },
        }
        created.append(rec)
    project.setdefault("measured_results", []).extend(created)
    project["updated_at"] = utc_now()
    project["paper_draft"] = build_draft(project)
    if project.get("analysis"):
        project["analysis"] = {**project["analysis"], "agent_trace": compute_agent_trace(project, project["analysis"])}
    persist()
    return created


@app.post("/api/v1/projects/{project_id}/results/upload")
async def upload_results(project_id: str, file: UploadFile = File(...)):
    project = get_project_or_404(project_id)
    content = await file.read()
    if not content or len(content) > 5 * 1024 * 1024:
        raise HTTPException(400, "Results file must be non-empty and under 5 MB")
    filename = file.filename or "results"
    rows: list[dict[str, Any]] = []
    if filename.lower().endswith(".json"):
        try:
            parsed = json.loads(content.decode("utf-8", errors="ignore"))
            if isinstance(parsed, list):
                rows = [x for x in parsed if isinstance(x, dict)]
            elif isinstance(parsed, dict):
                rows = parsed.get("results") if isinstance(parsed.get("results"), list) else [parsed]
        except Exception as e:
            raise HTTPException(400, f"Invalid JSON: {e}")
    elif filename.lower().endswith(".csv"):
        try:
            reader = csv.DictReader(io.StringIO(content.decode("utf-8-sig", errors="ignore")))
            rows = [dict(r) for r in reader]
        except Exception as e:
            raise HTTPException(400, f"Invalid CSV: {e}")
    else:
        raise HTTPException(400, "Upload .csv or .json results file")
    return {"uploaded": len(rows), "results": _record_results(project, rows, filename)}


@app.post("/api/v1/projects/{project_id}/results")
def add_results(project_id: str, payload: ResultsImport):
    return {"uploaded": len(payload.results), "results": _record_results(get_project_or_404(project_id), payload.results, payload.source)}


@app.get("/api/v1/projects/{project_id}/results")
def list_results(project_id: str):
    return get_project_or_404(project_id).get("measured_results", [])


@app.delete("/api/v1/projects/{project_id}/results/{result_id}")
def delete_result(project_id: str, result_id: str):
    project = get_project_or_404(project_id)
    before = len(project.get("measured_results", []))
    project["measured_results"] = [r for r in project.get("measured_results", []) if r.get("id") != result_id]
    if len(project["measured_results"]) == before:
        raise HTTPException(404, "Result not found")
    project["paper_draft"] = build_draft(project)
    persist()
    return {"deleted": True, "result_id": result_id}


def build_draft(project: dict[str, Any]) -> dict[str, Any]:
    papers = [state["papers"][pid] for pid in project.get("paper_ids", []) if pid in state["papers"]]
    analysis = project.get("analysis") or {}
    repo = project.get("repo_analysis") or {}
    title = project.get("name") or "Untitled Project"
    rq = project.get("research_question") or "How does this project compare to existing work, and what contribution can be validated?"
    contributions = [f"{n['title']} (candidate; {n['status'].replace('_', ' ')})" for n in (analysis.get('novelty_candidates') or [])[:5]]
    if not contributions:
        contributions = ["Contribution candidates not identified yet. Run analysis after adding papers and a repo."]
    gaps = analysis.get("gaps") or []
    roadmap = analysis.get("roadmap") or []
    related = []
    for p in papers:
        s = p.get("summary", {})
        related.append({
            "title": p.get("title"),
            "methods": s.get("methods", []),
            "datasets": s.get("datasets", []),
            "metrics": s.get("metrics", []),
            "limitations": s.get("limitations", []),
            "evidence": (p.get("evidence") or [])[:6],
        })
    measured = project.get("measured_results") or []
    if measured:
        exp_section = {
            "status": "Measured results uploaded (not simulated)",
            "required": [g["title"] for g in gaps if g.get("priority") == "P0"][:6],
            "measured_results": [r["fields"] for r in measured[:40]],
            "note": "Only uploaded/user-measured rows are listed. Mark remaining TODOs after running experiments.",
        }
    else:
        exp_section = {
            "status": "Partially/needs evidence",
            "required": [g["title"] for g in gaps if g.get("priority") == "P0"][:6],
            "measured_results": [],
            "note": "Insert only measured results. Leave TODOs for missing experiments.",
        }
    lc = project.get("literature_check") or {}
    reviews = state.get("reviews", {}).get(project["id"], [])
    return {
        "title": f"{title}: Evidence-Backed Comparison and Research Plan",
        "generated_at": utc_now(),
        "target_venue": project.get("target_venue"),
        "sections": {
            "abstract": f"This draft summarizes {title}. Research question: {rq} We compare the project against {len(papers)} provided paper(s) and repository evidence. Novelty claims are reported as potential candidates and require validation.",
            "introduction": ["Problem and motivation.", f"Research question: {rq}", "Why existing solutions are insufficient (based on provided papers)."],
            "related_work": related,
            "method": {"project_summary": {"repo_url": repo.get("repo_url"), "commit": repo.get("commit_hash"), "languages": repo.get("languages", []), "detected": repo.get("detected", {}), "signals": repo.get("signals", {})}, "note": "Describe the implemented system based on code evidence; do not claim unimplemented components."},
            "experiments_and_results": exp_section,
            "contributions_candidate": contributions,
            "limitations": analysis.get("limitations", []) + ["All novelty statements must be validated against broader literature and measured experiments."],
            "reproducibility_checklist": ["Provide exact commit hash and environment.", "List datasets, splits, seeds, and metrics.", "Include commands to reproduce results.", "Report mean/std over multiple runs where applicable."],
            "literature_check": {
                "query": lc.get("query"),
                "checked_at": lc.get("checked_at"),
                "works": (lc.get("ranked_works") or lc.get("works") or [])[:8],
                "note": "External works from OpenAlex/Crossref/arXiv; overlap is a lexical heuristic, not a novelty verdict.",
            },
            "review_decisions": reviews[-20:],
        },
        "readiness": analysis.get("readiness", {}),
        "executive_summary": analysis.get("executive_summary"),
        "next_actions": [r.get("action") for r in roadmap[:6]],
        "agent_trace": analysis.get("agent_trace", []),
        "bib_entries": bib_entries_for_project(project),
    }


@app.post("/api/v1/projects/{project_id}/paper/draft")
def generate_draft(project_id: str):
    project = get_project_or_404(project_id)
    if not project.get("analysis"):
        if project.get("paper_ids") or project.get("repo_analysis"):
            analyze_project(project_id)
            project = get_project_or_404(project_id)
        else:
            raise HTTPException(400, "Add papers/repo and run analysis first")
    project["paper_draft"] = build_draft(project)
    project["updated_at"] = utc_now()
    persist()
    return project["paper_draft"]


@app.get("/api/v1/projects/{project_id}/paper/draft")
def get_draft(project_id: str):
    project = get_project_or_404(project_id)
    if not project.get("paper_draft"):
        raise HTTPException(404, "Draft not generated yet")
    return project["paper_draft"]


def _draft_and_bib(project: dict[str, Any]) -> tuple[dict[str, Any], str]:
    draft = project.get("paper_draft") or build_draft(project)
    bib = build_bibtex(bib_entries_for_project(project))
    return draft, bib


def _download(content: Any, filename: str, media_type: str) -> Response:
    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.get("/api/v1/projects/{project_id}/paper/export.md", response_class=PlainTextResponse)
def export_draft_md(project_id: str):
    draft, bib = _draft_and_bib(get_project_or_404(project_id))
    return markdown_draft(draft, bib_entries_for_project(get_project_or_404(project_id)))


@app.get("/api/v1/projects/{project_id}/paper/export.tex", response_class=PlainTextResponse)
def export_draft_tex(project_id: str):
    project = get_project_or_404(project_id)
    draft, _ = _draft_and_bib(project)
    return latex_draft(draft, bib_entries_for_project(project))


@app.get("/api/v1/projects/{project_id}/paper/export.bib", response_class=PlainTextResponse)
def export_bibtex(project_id: str):
    _, bib = _draft_and_bib(get_project_or_404(project_id))
    return bib or "% No references yet.\n"


@app.get("/api/v1/projects/{project_id}/paper/export.docx")
def export_draft_docx(project_id: str):
    project = get_project_or_404(project_id)
    draft, _ = _draft_and_bib(project)
    try:
        data = docx_draft(draft, bib_entries_for_project(project))
    except ImportError:
        raise HTTPException(503, "DOCX export requires python-docx (pip install python-docx)")
    return _download(data, f"atlas-{project_id}.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")


@app.get("/api/v1/projects/{project_id}/paper/export.zip")
def export_draft_zip(project_id: str):
    project = get_project_or_404(project_id)
    draft, bib = _draft_and_bib(project)
    data = zip_bundle(draft, bib, project.get("analysis"))
    return _download(data, f"atlas-{project_id}.zip", "application/zip")


@app.post("/api/v1/projects/{project_id}/share")
def create_share(project_id: str):
    project = get_project_or_404(project_id)
    share_id = project.get("share_id") or new_share_id()
    project["share_id"] = share_id
    state.setdefault("shares", {})[share_id] = {"project_id": project_id, "created_at": utc_now()}
    persist()
    return {"share_id": share_id, "url": f"/api/v1/shares/{share_id}"}


@app.delete("/api/v1/projects/{project_id}/share")
def delete_share(project_id: str):
    project = get_project_or_404(project_id)
    share_id = project.pop("share_id", None)
    if share_id:
        state.get("shares", {}).pop(share_id, None)
    persist()
    return {"deleted": True, "share_id": share_id}


@app.get("/api/v1/shares/{share_id}")
def get_share(share_id: str):
    """Public read-only snapshot for a shared project."""
    s = state.get("shares", {}).get(share_id)
    if not s:
        raise HTTPException(404, "Share link not found")
    project = state["projects"].get(s["project_id"])
    if not project:
        raise HTTPException(404, "Shared project no longer exists")
    papers = []
    for pid in project.get("paper_ids", []):
        p = state["papers"].get(pid)
        if not p:
            continue
        papers.append({k: v for k, v in p.items() if k not in {"text_excerpt", "sha256"}})
    return {
        "read_only": True,
        "share_id": share_id,
        "shared_at": s.get("created_at"),
        "project": {k: v for k, v in project.items() if k not in {"share_id"}},
        "papers": papers,
        "reviews": state.get("reviews", {}).get(project["id"], []),
    }


@app.post("/api/v1/projects/seed-demo")
def seed_demo_project():
    """Create a preloaded demo project for instant evaluation."""
    project_id = new_id("prj")
    project = {
        "id": project_id,
        "name": "Demo: GNN Research Assistant",
        "domain": "AI/ML",
        "target_venue": "Workshop / arXiv preprint",
        "research_question": "How can we build an evidence-backed system that compares GNN research papers with code projects and helps publish new research?",
        "created_at": utc_now(),
        "updated_at": utc_now(),
        "paper_ids": [],
        "repo_analysis": None,
        "analysis": None,
        "paper_draft": None,
        "literature_check": None,
        "measured_results": [],
        "reviews": [],
        "share_id": None,
    }
    state["projects"][project_id] = project

    paper_specs = [
        {
            "title": "Semi-Supervised Classification with Graph Convolutional Networks",
            "url": "https://arxiv.org/abs/1609.02907",
            "text": "We propose Graph Convolutional Networks (GCN) for semi-supervised node classification. We evaluate accuracy on Cora, Citeseer, and PubMed datasets and compare against baseline methods. The method outperforms prior approaches and demonstrates effective graph representation learning. Limitations include scalability to very large graphs and sensitivity to graph structure."
        },
        {
            "title": "Graph Attention Networks",
            "url": "https://arxiv.org/abs/1710.10903",
            "text": "We propose Graph Attention Networks (GAT) that use attention mechanisms for node classification. We report accuracy and F1 on Cora and PubMed datasets, comparing against GCN baseline. The model improves performance by learning edge weights. Limitations include computational overhead and limited evaluation on inductive settings."
        }
    ]
    for spec in paper_specs:
        analysis = analyze_paper(text=spec["text"], title=spec["title"], source=spec["url"])
        pid = new_id("pap")
        state["papers"][pid] = {"id": pid, "project_id": project_id, "title": analysis["title"], "url": spec["url"], "doi": None, "notes": "Demo paper", "text_excerpt": spec["text"][:8000], "created_at": utc_now(), **analysis}
        project["paper_ids"].append(pid)

    project["repo_analysis"] = {
        "repo_url": "https://github.com/example/atlas-research-platform (sample)",
        "commit_hash": "demo-sample",
        "file_count": 42,
        "files_sample": ["backend/app/main.py", "backend/app/services/comparison.py", "frontend/app/page.tsx", "ml/training/gnn_reproduction.py", "README.md"],
        "languages": ["py", "ts", "tsx", "md", "json"],
        "signals": {"has_readme": True, "has_tests": False, "has_training_script": True, "has_eval_script": True, "has_docker": False, "has_notebook": False, "has_requirements": True},
        "detected": {"models": ["gcn", "gnn", "transformer"], "datasets": ["cora"], "metrics": ["accuracy", "f1"]},
        "evidence": [
            {"kind": "code_ref", "locator": "ml/training/gnn_reproduction.py:12", "snippet": "class GCN(torch.nn.Module):", "label": "models:gcn"},
            {"kind": "code_ref", "locator": "ml/training/gnn_reproduction.py:53", "snippet": "accuracy = float((pred[data.test_mask] == data.y[data.test_mask]).float().mean())", "label": "metrics:accuracy"},
            {"kind": "code_ref", "locator": "backend/app/main.py:1", "snippet": "FastAPI app exposing paper/repo analysis endpoints", "label": "models:transformer"},
            {"kind": "code_ref", "locator": "README.md:1", "snippet": "# ATLAS - Research-to-Paper Intelligence Platform", "label": "project:readme"},
        ],
        "analysis_note": "Sample repo analysis (preloaded demo). Connect a real GitHub repo to replace this.",
    }

    comparison = compare_project({"papers": [state["papers"][pid] for pid in project["paper_ids"]], "repo_analysis": project["repo_analysis"]})
    agent_trace = compute_agent_trace(project, comparison)
    demo_analysis = {**comparison, "agent_trace": agent_trace, "generated_at": utc_now(), "paper_count": len(project["paper_ids"]), "has_repo": True, "analysis_engine": "heuristic"}
    demo_analysis["executive_summary"] = build_executive_summary(project, demo_analysis)
    project["analysis"] = demo_analysis
    project["paper_draft"] = build_draft(project)
    project["updated_at"] = utc_now()
    persist()
    return project


@app.post("/api/v1/experiments/run-demo")
def run_demo_experiment(payload: DemoExperiment):
    exp_id = new_id("exp")
    record = {"id": exp_id, "benchmark": payload.benchmark, "seeds": payload.seeds, "execute_real": payload.execute_real, "status": "queued", "created_at": utc_now(), "metrics": None, "logs": []}
    state["experiments"][exp_id] = record
    persist()
    record["status"] = "running"
    record["logs"].append({"at": utc_now(), "level": "INFO", "message": "Starting demo experiment"})
    if payload.execute_real:
        try:
            from ml.training.gnn_reproduction import run_gnn_reproduction
            result = run_gnn_reproduction(payload.benchmark, payload.seeds)
            record["status"] = "completed"
            record["metrics"] = result
            record["logs"].append({"at": utc_now(), "level": "INFO", "message": "Real training completed"})
        except Exception as e:
            record["status"] = "failed"
            record["logs"].append({"at": utc_now(), "level": "ERROR", "message": str(e)})
            persist()
            raise HTTPException(422, f"Experiment failed: {e}")
    else:
        record["status"] = "blocked"
        record["metrics"] = {"execution_mode": "not_executed", "finding": "No simulated result. Set execute_real=true."}
        record["logs"].append({"at": utc_now(), "level": "WARNING", "message": "Blocked: execute_real=false"})
    persist()
    return record


@app.get("/api/v1/experiments")
def list_experiments():
    return sorted(state["experiments"].values(), key=lambda x: x["created_at"], reverse=True)


# --- Agent interoperability (A2A-style discovery + invoke) ---
def public_base(request: Request) -> str:
    host = request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc
    proto = (request.headers.get("x-forwarded-proto") or request.url.scheme or "http").split(",")[0].strip()
    return f"{proto}://{host}"


def build_chat_context(project: dict[str, Any]) -> str:
    """Compact, evidence-grounded context snapshot for Gemini (no fabricated claims)."""
    if not project:
        return "No project selected."
    analysis = project.get("analysis") or {}
    summary = analysis.get("executive_summary") or {}
    papers = [state["papers"][pid] for pid in project.get("paper_ids", []) if pid in state["papers"]]
    paper_lines = []
    for p in papers:
        s = p.get("summary") or {}
        paper_lines.append(
            f"- {p.get('title')}: methods={s.get('methods', [])[:6]}, datasets={s.get('datasets', [])[:6]}, "
            f"metrics={s.get('metrics', [])[:6]}, reported_results={s.get('reported_results', [])[:4]}, "
            f"claims={s.get('reported_claims', [])[:2]}"
        )
    repo = project.get("repo_analysis") or {}
    ev_items = collect_evidence(project)[:40]
    ev_lines = [
        f"- [{e.get('kind')}] {e.get('locator')}: {str(e.get('snippet', ''))[:220]}"
        for e in ev_items
    ]
    lines = [
        f"Project: {project.get('name')} | domain={project.get('domain')} | venue={project.get('target_venue')}",
        f"Research question: {project.get('research_question') or 'n/a'}",
        f"Overview: {summary.get('overview') or 'No analysis run yet.'}",
        "PAPERS:\n" + ("\n".join(paper_lines) or "- none"),
        f"REPO: {repo.get('repo_url') or 'none'} | files={repo.get('file_count')} | languages={repo.get('languages', [])[:8]} | signals={repo.get('signals', {})}",
        "ALIGNMENT (status | item | paper evidence | code evidence):\n" + "\n".join(
            f"- {a.get('status')} | {a.get('item')} | "
            f"{(a.get('paper_evidence') or {}).get('locator', '')} | "
            f"{(a.get('code_evidence') or {}).get('locator', '')}"
            for a in (analysis.get("alignment") or [])[:30]
        ),
        "IMPLEMENTED:\n" + "\n".join(f"- {x.get('item')}" for x in summary.get("implemented", [])) or "- none",
        "MISSING / UNCLEAR:\n" + "\n".join(f"- {x.get('item')}" for x in summary.get("missing", [])) or "- none",
        "INNOVATION CANDIDATES:\n" + "\n".join(
            f"- {n.get('title')}: {n.get('description')} (validate: {n.get('validation_needed')})"
            for n in summary.get("innovations", [])
        ) or "- none",
        "GAPS:\n" + "\n".join(f"- {g.get('priority')} {g.get('title')}: {g.get('suggested_action')}" for g in summary.get("priority_gaps", [])) or "- none",
        "PUBLISHING STEPS:\n" + "\n".join(f"- {s}" for s in summary.get("publishing_steps", [])) or "- none",
        "MEASURED RESULTS:\n" + "\n".join(
            f"- {r.get('source')}: {r.get('fields')}" for r in (project.get("measured_results") or [])[:12]
        ) or "- none uploaded",
        "LITERATURE CHECK:\n" + "\n".join(
            f"- {w.get('title')} ({w.get('year')}) overlap={w.get('overlap')}"
            for w in ((project.get("literature_check") or {}).get("ranked_works") or [])[:10]
        ) or "- not run",
        "EVIDENCE EXCERPTS:\n" + ("\n".join(ev_lines) or "- none"),
    ]
    return "\n".join(lines)[:26000]


def local_chat_reply(project: dict[str, Any], message: str) -> str:
    """Honest local fallback when Gemini is not configured."""
    summary = ((project or {}).get("analysis") or {}).get("executive_summary") or {}
    q = message.lower()
    if not project:
        return (
            "Select or create a project first, then ask me about its papers, repo, gaps, "
            "innovations, or paper draft. Add your GEMINI_API_KEY to `.env` and restart the "
            "backend to enable conversational answers."
        )
    if any(k in q for k in ("implement", "built", "done", "covered")):
        items = summary.get("implemented", [])
        return "**Implemented (with evidence)**\n" + "\n".join(
            f"- {x.get('item')} ({x.get('paper')})" for x in items[:12]
        ) + ("\n\nNo implemented items found yet — check the alignment matrix." if not items else "")
    if any(k in q for k in ("miss", "missing", "gap", "lack", "todo")):
        items = summary.get("missing", [])
        gaps = summary.get("priority_gaps", [])
        return (
            "**Missing / unclear vs papers**\n" + "\n".join(f"- {x.get('item')}" for x in items[:12])
            + "\n\n**Priority gaps**\n" + "\n".join(f"- {g.get('priority')}: {g.get('title')} → {g.get('suggested_action')}" for g in gaps[:6])
        )
    if any(k in q for k in ("innovat", "novel", "new", "contribution")):
        items = summary.get("innovations", [])
        return (
            "**Potential innovations (relative to provided papers only):**\n" + "\n".join(
                f"- {n.get('title')}: {n.get('description')} — validate: {n.get('validation_needed')}"
                for n in items[:8]
            ) + "\n\nRun a broader literature check and measured experiments before claiming novelty."
        )
    if any(k in q for k in ("publish", "paper", "draft", "write", "venue", "submit")):
        return (
            "**Publishing checklist**\n" + "\n".join(f"- {s}" for s in summary.get("publishing_steps", []))
            + "\n\nUse **Generate paper draft** and export `.md/.tex/.bib/.docx/.zip`. "
            "Measured results must be uploaded; ATLAS will not fabricate them."
        )
    return (
        summary.get("overview", "No analysis run yet.")
        + "\n\nAsk me: *what is implemented?*, *what is missing?*, *what are the innovations?*, "
        "*how do I publish this?*, or *summarize the papers*. "
        "For free-form evidence-grounded chat, paste your GEMINI_API_KEY into `.env` and restart the backend."
    )


# --- Gemini research chatbot (evidence-grounded) ---
@app.post("/api/v1/projects/{project_id}/chat")
def project_chat(project_id: str, payload: ChatMessage):
    project = get_project_or_404(project_id)
    if not project.get("analysis"):
        raise HTTPException(400, "Run analysis before chatting so answers are evidence-grounded.")
    history = (state["chats"].get(project_id) or [])[-12:]
    context = build_chat_context(project) if payload.use_context else ""
    cfg = gemini_config()
    if cfg["enabled"]:
        res = chat_with_gemini(history, payload.message, context)
        if res.get("ok"):
            reply = res["reply"]
            provider = f"Google Gemini ({res.get('model', cfg['model'])})"
        else:
            reply = f"**Gemini error:** {res.get('error')}\n\n" + local_chat_reply(project, payload.message)
            provider = "local evidence fallback (Gemini failed)"
    else:
        reply = local_chat_reply(project, payload.message)
        provider = "local evidence fallback (set GEMINI_API_KEY in .env)"
    entry_user = {"role": "user", "content": payload.message, "created_at": utc_now()}
    entry_bot = {"role": "assistant", "content": reply, "provider": provider, "created_at": utc_now()}
    state["chats"].setdefault(project_id, []).extend([entry_user, entry_bot])
    state["chats"][project_id] = state["chats"][project_id][-30:]
    persist()
    return {"project_id": project_id, "reply": reply, "provider": provider, "messages": state["chats"][project_id]}


@app.get("/api/v1/projects/{project_id}/chat")
def get_chat(project_id: str):
    get_project_or_404(project_id)
    return {"project_id": project_id, "messages": state["chats"].get(project_id, []), "gemini": gemini_config()["enabled"]}


@app.delete("/api/v1/projects/{project_id}/chat")
def clear_chat(project_id: str):
    get_project_or_404(project_id)
    state["chats"][project_id] = []
    persist()
    return {"project_id": project_id, "messages": []}


@app.get("/.well-known/agent-card.json")
def agent_card(request: Request):
    base = public_base(request)
    return {
        "name": "ATLAS Research-to-Paper Agent",
        "description": "Evidence-backed comparison of research papers and code projects, literature checks, and paper drafting.",
        "url": base,
        "version": VERSION,
        "protocolVersion": "0.3.0",
        "capabilities": {"streaming": False, "pushNotifications": False, "stateTransitionHistory": True},
        "defaultInputModes": ["text/plain", "application/json"],
        "defaultOutputModes": ["application/json", "text/markdown", "application/x-bibtex"],
        "skills": [
            {"id": "analyze_project", "name": "Analyze Papers vs Project", "description": "Build evidence-backed alignment, gaps, novelty candidates, roadmap, and draft.", "tags": ["research", "comparison", "evidence"]},
            {"id": "literature_check", "name": "Broad Literature Check", "description": "Search OpenAlex/Crossref/arXiv and score lexical overlap.", "tags": ["literature", "novelty"]},
            {"id": "evidence_inspect", "name": "Evidence Inspector", "description": "Return page- and code-locator citations for a project.", "tags": ["evidence", "citations"]},
            {"id": "draft_paper", "name": "Generate Paper Draft", "description": "Generate Markdown/LaTeX/BibTeX/DOCX/ZIP research draft packages.", "tags": ["paper", "publishing"]},
            {"id": "research_chat", "name": "Gemini Research Chatbot", "description": "Evidence-grounded conversational Q&A over papers, repo, gaps, innovations, and publishing steps.", "tags": ["chat", "gemini", "evidence"]},
        ],
        "extensions": {"agentic_web": {"manifest": "/agent-manifest.json", "invoke": "/api/v1/agent/invoke"}},
    }


@app.get("/agent-manifest.json")
def agent_manifest(request: Request):
    base = public_base(request)
    return {
        "name": "ATLAS Research-to-Paper Agent",
        "version": VERSION,
        "base_url": base,
        "discovery": f"{base}/.well-known/agent-card.json",
        "capabilities": capabilities(),
        "endpoints": {
            "invoke": "/api/v1/agent/invoke",
            "analyze": "/api/v1/projects/{id}/analyze",
            "analyze_async": "/api/v1/projects/{id}/analyze/async",
            "literature_check": "/api/v1/projects/{id}/literature-check",
            "evidence": "/api/v1/projects/{id}/evidence",
            "exports": ["/api/v1/projects/{id}/paper/export.md", "/api/v1/projects/{id}/paper/export.tex", "/api/v1/projects/{id}/paper/export.bib", "/api/v1/projects/{id}/paper/export.docx", "/api/v1/projects/{id}/paper/export.zip"],
            "shares": "/api/v1/shares/{share_id}",
            "jobs": "/api/v1/jobs/{job_id}",
            "chat": "/api/v1/projects/{id}/chat",
        },
    }


@app.post("/api/v1/agent/invoke")
def agent_invoke(payload: AgentInvokeRequest):
    task = payload.task.strip().lower()
    if task == "status":
        return {"agent": "ATLAS", "task": task, "status": "completed", "result": capabilities()}
    if not payload.project_id:
        raise HTTPException(400, "project_id is required for this task")
    project = get_project_or_404(payload.project_id)
    evidence: list[dict[str, Any]] = []
    if task == "analyze":
        result = analyze_project(payload.project_id, AnalysisOptions(use_llm=payload.use_llm))
        evidence = collect_evidence(project)
    elif task == "literature-check":
        result = _literature_check(payload.project_id, payload.query)
    elif task == "evidence":
        evidence = collect_evidence(project, payload.query)
        result = {"count": len(evidence), "items": evidence[:40]}
    elif task == "draft":
        if not project.get("analysis"):
            analyze_project(payload.project_id, AnalysisOptions(use_llm=payload.use_llm))
            project = get_project_or_404(payload.project_id)
        draft = build_draft(project)
        result = {"draft": draft, "markdown": markdown_draft(draft, bib_entries_for_project(project))}
    elif task == "summarize":
        analysis = project.get("analysis") or {}
        result = analysis.get("executive_summary") or {
            "project": project["name"],
            "overview": "No analysis run yet.",
            "readiness": analysis.get("readiness"),
            "top_gaps": analysis.get("gaps", [])[:5],
            "novelty_candidates": analysis.get("novelty_candidates", [])[:5],
            "roadmap": analysis.get("roadmap", [])[:5],
        }
        evidence = collect_evidence(project)[:30]
    elif task == "chat":
        msg = (payload.query or "").strip()
        if not msg:
            raise HTTPException(400, "query is required for chat task")
        result = project_chat(payload.project_id, ChatMessage(message=msg))
    else:
        raise HTTPException(400, f"Unknown task: {payload.task}. Supported: status, analyze, literature-check, evidence, draft, summarize, chat")
    return {"agent": "ATLAS Research-to-Paper Agent", "task": task, "status": "completed", "result": result, "evidence": evidence}
