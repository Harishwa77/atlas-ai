"""End-to-end smoke test for the current ATLAS API (uses isolated temporary state)."""
from __future__ import annotations

import io
import json
import os
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "backend"))

TMP = Path(tempfile.mkdtemp(prefix="atlas_smoke_"))
os.environ["ATLAS_DATABASE_URL"] = ""

from backend.app.services import storage  # noqa: E402
storage.DATA_DIR = TMP
storage.STATE_PATH = TMP / "atlas_state.json"

from fastapi.testclient import TestClient  # noqa: E402
from backend.app.main import app  # noqa: E402

client = TestClient(app)


def check(name: str, cond: bool, detail: str = "") -> None:
    if not cond:
        raise AssertionError(f"FAILED: {name} {detail}")
    print(f"OK  {name}")


def make_pdf() -> bytes:
    from reportlab.pdfgen import canvas

    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    c.drawString(72, 760, "Graph Neural Networks for Node Classification")
    c.drawString(72, 720, "Abstract")
    c.drawString(72, 700, "We propose Graph Convolutional Networks evaluated on Cora with accuracy 81.5%.")
    c.drawString(72, 660, "Method")
    c.drawString(72, 640, "We use GCN and compare against GAT baseline. arXiv:1609.02907")
    c.showPage()
    c.drawString(72, 760, "Results")
    c.drawString(72, 740, "Accuracy 81.5% and F1 80.1% on Cora dataset.")
    c.showPage()
    c.save()
    return buf.getvalue()


def make_project_zip() -> bytes:
    buf = io.BytesIO()
    files = {
        "README.md": "# Demo Research Project\nGCN implementation on Cora.\n",
        "requirements.txt": "torch\nnumpy\n",
        "train.py": "class GCN(torch.nn.Module):\n    pass\n# train on cora\n",
        "eval.py": "accuracy = 0.815\nf1 = 0.801\n",
    }
    with zipfile.ZipFile(buf, "w") as z:
        for name, content in files.items():
            z.writestr(name, content)
    return buf.getvalue()


r = client.get("/api/v1/health"); check("health", r.status_code == 200 and r.json()["version"] == app.version)
check("health alias", client.get("/health").status_code == 200)
r = client.get("/api/v1/capabilities"); caps = r.json(); check("capabilities", caps["storage"] == "json-file" and "exports" in caps)
check("discovery card", client.get("/.well-known/agent-card.json").status_code == 200)
check("agent manifest", client.get("/agent-manifest.json").status_code == 200)
check("overview", client.get("/api/v1/overview").status_code == 200)

r = client.post("/api/v1/projects", json={"name": "Smoke Research", "domain": "AI/ML", "target_venue": "Workshop", "research_question": "GCN accuracy on Cora"})
check("create project", r.status_code == 200); pid = r.json()["id"]

r = client.post(f"/api/v1/projects/{pid}/papers/import", json={"title": "GCN paper", "url": "https://arxiv.org/abs/1609.02907", "text": "We propose GCN for Cora node classification and report accuracy 81.5%. Limitations include scalability."})
check("import paper", r.status_code == 200 and len(r.json().get("evidence", [])) > 0, r.text[:300])

r = client.post(f"/api/v1/projects/{pid}/papers/upload", files={"file": ("gcn.pdf", make_pdf(), "application/pdf")}, data={"use_ocr": "false"})
check("upload pdf + ocr flag", r.status_code == 200 and r.json()["pdf"]["extracted_pages"] == 2, r.text[:300])

r = client.post(f"/api/v1/projects/{pid}/papers/upload-many", files=[("files", ("extra.pdf", make_pdf(), "application/pdf"))], data={"use_ocr": "false"})
check("upload-many", r.status_code == 200 and r.json()["uploaded"] == 1, r.text[:300])

r = client.post(f"/api/v1/projects/{pid}/repo/upload-zip", files={"file": ("project.zip", make_project_zip(), "application/zip")})
check("zip repo upload", r.status_code == 200 and r.json()["file_count"] == 4 and len(r.json()["evidence"]) > 0, r.text[:300])

r = client.post(f"/api/v1/projects/{pid}/analyze", json={"use_llm": False})
analysis = r.json(); check("analyze", r.status_code == 200 and len(analysis["alignment"]) > 0 and "readiness" in analysis, r.text[:300])
check("agent trace", len(analysis["agent_trace"]) >= 6)

r = client.post(f"/api/v1/projects/{pid}/analyze/async", json={"use_llm": False})
check("async analyze submit", r.status_code == 200 and r.json()["status"] in {"queued", "running", "completed"})
job_id = r.json()["id"]
for _ in range(30):
    j = client.get(f"/api/v1/jobs/{job_id}").json()
    if j["status"] in {"completed", "failed"}:
        break
    import time; time.sleep(0.1)
check("async analyze job completed", j["status"] == "completed", str(j))

r = client.post(f"/api/v1/projects/{pid}/literature-check", json={"query": "graph convolutional networks cora", "max_results": 4})
lc = r.json(); check("literature check", r.status_code == 200 and "works" in lc and "ranked_works" in lc, r.text[:300])
check("novelty external overlap annotated", any("external_literature_checked" in n for n in client.get(f"/api/v1/projects/{pid}/analysis").json()["novelty_candidates"]))

r = client.get(f"/api/v1/projects/{pid}/evidence"); ev = r.json()["items"]
check("evidence inspector", r.status_code == 200 and len(ev) > 5, str(len(ev)))
check("evidence filter", client.get(f"/api/v1/projects/{pid}/evidence", params={"q": "cora"}).json()["items"] is not None)

r = client.post(f"/api/v1/projects/{pid}/reviews", json={"item_type": "novelty", "item_key": "Project includes cora", "decision": "accept", "note": "validated"})
check("review create", r.status_code == 200)
check("review list", len(client.get(f"/api/v1/projects/{pid}/reviews").json()) == 1)

r = client.post(f"/api/v1/projects/{pid}/results/upload", files={"file": ("results.csv", b"method,dataset,accuracy\nGCN,Cora,81.5\n", "text/csv")})
check("results CSV upload", r.status_code == 200 and r.json()["uploaded"] == 1, r.text[:300])
r = client.post(f"/api/v1/projects/{pid}/results", json={"source": "manual", "results": [{"method": "GAT", "accuracy": "83.0"}]})
check("results JSON add", r.status_code == 200 and r.json()["uploaded"] == 1)
check("results list", len(client.get(f"/api/v1/projects/{pid}/results").json()) == 2)

r = client.post(f"/api/v1/projects/{pid}/paper/draft")
check("draft generate", r.status_code == 200 and "measured_results" in r.json()["sections"]["experiments_and_results"])

for fmt, needle in [("md", "# "), ("tex", "\\documentclass"), ("bib", "@")]:
    r = client.get(f"/api/v1/projects/{pid}/paper/export.{fmt}")
    check(f"export .{fmt}", r.status_code == 200 and needle in r.text, r.text[:160])
r = client.get(f"/api/v1/projects/{pid}/paper/export.docx")
check("export .docx", r.status_code == 200 and r.content[:2] == b"PK", str(r.status_code))
r = client.get(f"/api/v1/projects/{pid}/paper/export.zip")
check("export .zip", r.status_code == 200 and r.content[:2] == b"PK", str(r.status_code))
with zipfile.ZipFile(io.BytesIO(r.content)) as z:
    check("zip bundle contents", set(z.namelist()) >= {"draft.md", "draft.tex", "references.bib", "evidence_and_analysis.json"})

r = client.post(f"/api/v1/projects/{pid}/share"); sid = r.json()["share_id"]
check("share create", r.status_code == 200 and bool(sid))
r = client.get(f"/api/v1/shares/{sid}")
check("share read-only snapshot", r.status_code == 200 and r.json()["read_only"] is True and len(r.json()["papers"]) >= 3)

for task in ["status", "summarize", "evidence", "draft", "analyze", "literature-check"]:
    r = client.post("/api/v1/agent/invoke", json={"task": task, "project_id": pid})
    check(f"agent invoke {task}", r.status_code == 200 and r.json()["status"] == "completed", r.text[:200])

r = client.post("/api/v1/experiments/run-demo", json={"execute_real": False})
check("experiment blocked (no simulation)", r.status_code == 200 and r.json()["status"] == "blocked")

os.environ["ATLAS_API_TOKEN"] = "secret-test-token"
check("auth blocks without key", client.get("/api/v1/projects").status_code == 401)
check("auth allows with key", client.get("/api/v1/projects", headers={"x-api-key": "secret-test-token"}).status_code == 200)
check("share stays public with auth", client.get(f"/api/v1/shares/{sid}").status_code == 200)
del os.environ["ATLAS_API_TOKEN"]

check("seed demo", client.post("/api/v1/projects/seed-demo").status_code == 200)
print("\nALL SMOKE TESTS PASSED")
