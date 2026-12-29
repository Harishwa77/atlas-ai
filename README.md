# ATLAS — Research-to-Paper Intelligence Platform (v0.7.0)

ATLAS turns multiple research papers + a code project into an **evidence-backed research plan and publishable paper package**.

**Live public demo:** https://school-measurements-ins-advertisement.trycloudflare.com  
**Walkthrough video:** [`docs/walkthrough/atlas-walkthrough.mp4`](docs/walkthrough/atlas-walkthrough.mp4) (30 s, 1280×800, frames in `docs/walkthrough/`)

## Product flow
1. Create a project workspace (name / domain / venue / research question).
2. Add research papers:
   - Drag-and-drop **multi-PDF upload** (PyMuPDF + pypdf fallback, page-wise text, section detection, arXiv ID / DOI detection, page-level citations).
   - **Optional OCR fallback** for scanned PDFs (`pytesseract` + Tesseract binary).
   - arXiv URL (metadata/abstract auto-fetch), DOI (Crossref metadata), or pasted text.
   - **Optional OpenAI-compatible LLM** for structured extraction/comparison; quotes and numeric values are verified against the source text before being accepted.
3. Connect your project via a **public GitHub URL** or **project ZIP upload** — static analysis only, no untrusted code execution.
4. Run a multi-step agent analysis (sync or queued background job). With a GitHub repo and no paper upload, ATLAS infers a search topic from the README and detected code signals, then checks open-access works in OpenAlex and arXiv, Crossref metadata, and recent news through GDELT:
   - Paper Ingestion, Repo Analysis, Alignment, Novelty & Gap, Broader Literature, Results Evidence, Research Planner, Paper Draft.
5. Review:
   - Publication readiness score + breakdown
   - Alignment matrix (`Implemented / Partial / Missing / Different / Unclear`) with paper quotes and code locators
   - What's missing (gaps) + suggested actions
   - Corpus-relative potential novelty candidates
   - **Broader literature check** (open-access OpenAlex works / arXiv, Crossref metadata, and recent GDELT news) with lexical overlap scoring
   - **Repository research assessment** with evidence-backed pros, risks, possible contributions, and publication guidance
   - **Evidence inspector** (search/filter every citation)
   - **Review workflow** (`accept / needs_evidence / defer / reject`)
   - **Measured results upload** (CSV/JSON; never simulated)
   - Research roadmap
6. Export a paper package: **Markdown, LaTeX, BibTeX, DOCX, ZIP** (`draft.md`, `draft.tex`, `references.bib`, `evidence_and_analysis.json`).
7. Share a **read-only link** or invoke ATLAS as an **interoperable agent** (`/.well-known/agent-card.json`, `/agent-manifest.json`, `POST /api/v1/agent/invoke`).

> **Honesty note:** novelty is reported as *potential novelty relative to the provided papers*, plus lexical overlap against external literature — never a global novelty verdict. The system does not fabricate results or citations; missing results remain explicit TODOs.

## Quick start (local)
```powershell
# terminal 1
cd backend
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
# optional OCR: pip install -r requirements-ocr.txt (also install Tesseract binary)
python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000 --reload

# terminal 2
cd frontend
npm install
npm run dev -- -H 127.0.0.1 -p 3005
```
Open `http://127.0.0.1:3005` and click **Load demo**.

### Same-origin deployment (recommended for public demos)
```powershell
# frontend build: relative /api paths + server-side proxy to backend
cd frontend
$env:NEXT_PUBLIC_ATLAS_API = ""
$env:ATLAS_BACKEND_ORIGIN = "http://127.0.0.1:8000"
npm run build
$env:ATLAS_BACKEND_ORIGIN = "http://127.0.0.1:8000"
npx next start -H 127.0.0.1 -p 3005

# public tunnel (optional)
cloudflared tunnel --no-autoupdate --url http://127.0.0.1:3005
```
See [`docs/deployment.md`](docs/deployment.md) for Docker, Postgres, auth, LLM, and tunnel details.

## Optional configuration (`.env.example`)
| Variable | Purpose |
| --- | --- |
| `ATLAS_LLM_BASE_URL`, `ATLAS_LLM_API_KEY`, `ATLAS_LLM_MODEL` | Enable OpenAI-compatible structured extraction/comparison |
| `GROQ_API_KEY`, `GROQ_MODEL` | Enable Groq chat; the default model supports Groq browser search |
| `ATLAS_API_TOKEN` | Require `x-api-key` / `Bearer` on API routes (health, capabilities, discovery & share links stay public) |
| `ATLAS_DATABASE_URL` | PostgreSQL state backend via SQLAlchemy; falls back to `data/atlas_state.json` |
| `ATLAS_BACKEND_ORIGIN` | Server-side proxy target for Next.js same-origin deployment |
| `NEXT_PUBLIC_ATLAS_API` | Browser API base URL; set to empty string for same-origin |

## API (v0.7.0)
- Discovery & status: `GET /health`, `/api/v1/health`, `/api/v1/capabilities`, `/api/v1/overview`, `/.well-known/agent-card.json`, `/agent-manifest.json`
- Projects: `POST /api/v1/projects`, `GET /api/v1/projects`, `GET/DELETE /api/v1/projects/{id}`, `POST /api/v1/projects/seed-demo`
- Papers: `POST /papers/import`, `/papers/upload` (`use_ocr`, `use_llm`), `/papers/upload-many` (`use_ocr`, `use_llm`), `GET /papers`, `DELETE /papers/{paper_id}`
- Repo: `POST /repo/connect` (GitHub), `POST /repo/upload-zip` (ZIP)
- Analysis: `POST /analyze` (`use_llm`), `POST /analyze/async`, `GET /analysis`, `GET /api/v1/jobs/{id}`
- Literature: `POST /literature-check` (`query`, `async_mode`), `GET /literature-check`
- Evidence & reviews: `GET /evidence?q=&kind=`, `POST/GET /reviews`, `DELETE /reviews/{id}`
- Measured results: `POST /results/upload` (CSV/JSON file), `POST /results` (JSON rows), `GET /results`, `DELETE /results/{id}`
- Draft & exports: `POST/GET /paper/draft`, `GET /paper/export.md`, `.tex`, `.bib`, `.docx`, `.zip`
- Sharing: `POST/DELETE /projects/{id}/share`, `GET /api/v1/shares/{share_id}` (public read-only)
- Agent interop: `POST /api/v1/agent/invoke` (`status`, `summarize`, `analyze`, `literature-check`, `evidence`, `draft`)
- Real experiment demo: `POST /api/v1/experiments/run-demo` (`execute_real=true`), `GET /api/v1/experiments`
- Interactive OpenAPI docs: `/docs`

## Architecture
- `backend/app/main.py` — FastAPI API, worker jobs, auth guard, agent card & invoke
- `backend/app/services/paper_analyzer.py`, `pdf_parser.py`, `ocr.py`, `llm.py` — paper ingestion + optional LLM/OCR
- `backend/app/services/repo_analyzer.py` — GitHub clone / ZIP static analysis with locators
- `backend/app/services/comparison.py`, `literature_search.py`, `arxiv.py` — alignment, gaps, novelty, roadmap, external literature
- `backend/app/services/bibtex.py`, `draft_export.py` — BibTeX, Markdown, LaTeX, DOCX, ZIP
- `backend/app/services/storage.py`, `jobs.py`, `auth.py` — JSON/Postgres persistence, job queue, optional token auth
- `frontend/app/page.tsx` — tabbed workspace UI; `frontend/next.config.ts` — optional same-origin proxy
- `ml/training/gnn_reproduction.py` — real GCN/Cora reproduction runner
- `backend/tests/smoke_v06.py` — end-to-end API smoke test using isolated temporary state

## Tests
```powershell
python -m py_compile (Get-ChildItem backend/app -Filter *.py -Recurse | Select-Object -ExpandProperty FullName)
python backend/tests/smoke_v06.py
cd frontend; npx tsc --noEmit; npm run build
```

## Known limitations
- Heuristic fallback runs without an LLM; configure `ATLAS_LLM_*` for richer extraction/comparison.
- Novelty is corpus-relative plus lexical overlap; human validation against full literature is still required.
- OCR requires Tesseract installed; otherwise scanned PDFs produce an explicit warning.
- GitHub analysis clones public repos only; no untrusted code is executed.
- Cloudflare Quick Tunnel URLs are ephemeral and change when the tunnel restarts.
