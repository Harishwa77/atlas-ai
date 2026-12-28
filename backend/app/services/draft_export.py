from __future__ import annotations

import io
import json
import zipfile
from typing import Any

from .bibtex import citation_key, paper_bibtex


def markdown_draft(draft: dict[str, Any], bib_entries: list[dict[str, Any]] | None = None) -> str:
    sec = draft["sections"]
    lines = [f"# {draft['title']}", "", f"Generated: {draft['generated_at']}", ""]
    lines += ["## Abstract", sec["abstract"], "", "## Introduction"]
    lines += [f"- {x}" for x in sec["introduction"]]
    lines += ["", "## Related Work (from provided papers)"]
    keys = {}
    for p in bib_entries or []:
        k, _ = paper_bibtex(p)
        keys[(p.get("title") or "").lower()] = k
    for p in sec["related_work"]:
        k = keys.get((p.get("title") or "").lower())
        cite = f" [@{k}]" if k else ""
        lines.append(f"- **{p.get('title')}**{cite} | methods: {', '.join(p.get('methods',[])) or '-'} | datasets: {', '.join(p.get('datasets',[])) or '-'} | metrics: {', '.join(p.get('metrics',[])) or '-'}")
    if not sec["related_work"]:
        lines.append("- No papers provided.")
    lines += ["", "## Method / Project Evidence"]
    ms = sec["method"]["project_summary"]
    lines.append(f"- Repo: {ms.get('repo_url') or '-'}")
    lines.append(f"- Commit: {ms.get('commit') or '-'}")
    lines.append(f"- Languages: {', '.join(ms.get('languages',[])) or '-'}")
    lines.append(f"- Detected: {json.dumps(ms.get('detected',{}), ensure_ascii=False)}")
    lines.append(f"- Signals: {json.dumps(ms.get('signals',{}), ensure_ascii=False)}")
    lines += ["", "## Candidate Contributions (needs validation)"] + [f"- {c}" for c in sec["contributions_candidate"]]
    lines += ["", "## Experiments and Results (evidence required)", f"- Status: {sec['experiments_and_results']['status']}"]
    lines += [f"- TODO: {r}" for r in sec["experiments_and_results"]["required"]]
    lines += ["", "## Limitations"] + [f"- {x}" for x in sec["limitations"]]
    lines += ["", "## Reproducibility Checklist"] + [f"- [ ] {x}" for x in sec["reproducibility_checklist"]]
    lines += ["", "## Next Actions"] + [f"- {a}" for a in draft.get("next_actions", [])]
    lines += ["", "## Agent Trace"] + [f"- {t.get('agent')}: {t.get('status')} - {t.get('message')}" for t in draft.get("agent_trace", [])]
    lines += ["", "---", "Novelty note: candidates are potential novelty relative to provided papers only; verify against broader literature and real experiments."]
    return "\n".join(lines)


def latex_draft(draft: dict[str, Any], bib_entries: list[dict[str, Any]] | None = None) -> str:
    sec = draft["sections"]
    esc = lambda s: str(s).replace("&", "\\&").replace("%", "\\%").replace("_", "\\_").replace("#", "\\#")
    keys = {}
    for p in bib_entries or []:
        k, _ = paper_bibtex(p)
        keys[(p.get("title") or "").lower()] = k
    ms = sec["method"]["project_summary"]
    out = [
        "\\documentclass[11pt]{article}",
        "\\usepackage[margin=1in]{geometry}",
        "\\title{" + esc(draft["title"]) + "}",
        "\\author{ATLAS Research Assistant}",
        "\\date{" + esc(draft["generated_at"][:10]) + "}",
        "\\begin{document}", "\\maketitle",
        "\\begin{abstract}", esc(sec["abstract"]), "\\end{abstract}",
        "\\section{Introduction}",
    ]
    out += [f"\\item {esc(x)}" for x in sec["introduction"]]
    if len(out) > 0 and out[-1].startswith("\\item"):
        out.insert(len(out) - len(sec["introduction"]), "\\begin{itemize}")
        out.append("\\end{itemize}")
    out += ["\\section{Related Work}"]
    for p in sec["related_work"]:
        k = keys.get((p.get("title") or "").lower())
        cite = f"~\\cite{{{k}}}" if k else ""
        out.append(f"\\paragraph{{{esc(p.get('title'))}{cite}}}")
        out.append("Methods: " + esc(", ".join(p.get("methods", [])) or "-") + "; Datasets: " + esc(", ".join(p.get("datasets", [])) or "-") + ".")
    out += ["\\section{Method and Project Evidence}", f"Repository: \\url{{{ms.get('repo_url') or '-'}}}", f"Commit: {esc(ms.get('commit') or '-')}", f"Detected: {esc(json.dumps(ms.get('detected',{})))}"]
    out += ["\\section{Candidate Contributions (needs validation)}"]
    out += [f"\\item {esc(c)}" for c in sec["contributions_candidate"]]
    idx = len(out) - len(sec["contributions_candidate"])
    out.insert(idx, "\\begin{itemize}"); out.append("\\end{itemize}")
    out += ["\\section{Experiments and Results}", "Status: " + esc(sec["experiments_and_results"]["status"])]
    out += [f"\\item TODO: {esc(r)}" for r in sec["experiments_and_results"]["required"]]
    if sec["experiments_and_results"]["required"]:
        idx = len(out) - len(sec["experiments_and_results"]["required"])
        out.insert(idx, "\\begin{itemize}"); out.append("\\end{itemize}")
    out += ["\\section{Limitations}"] + [f"\\item {esc(x)}" for x in sec["limitations"]]
    if sec["limitations"]:
        idx = len(out) - len(sec["limitations"])
        out.insert(idx, "\\begin{itemize}"); out.append("\\end{itemize}")
    out += ["\\section{Reproducibility Checklist}"]
    out += [f"\\item {esc(x)}" for x in sec["reproducibility_checklist"]]
    out.insert(len(out) - len(sec["reproducibility_checklist"]), "\\begin{itemize}")
    out.append("\\end{itemize}")
    out += ["\\bibliographystyle{plain}", "\\bibliography{references}", "\\end{document}"]
    return "\n".join(out) + "\n"


def docx_draft(draft: dict[str, Any], bib_entries: list[dict[str, Any]] | None = None) -> bytes:
    from docx import Document  # type: ignore

    sec = draft["sections"]
    doc = Document()
    doc.add_heading(draft["title"], 0)
    doc.add_paragraph(f"Generated: {draft['generated_at']}")
    doc.add_heading("Abstract", 1); doc.add_paragraph(sec["abstract"])
    doc.add_heading("Introduction", 1)
    for x in sec["introduction"]: doc.add_paragraph(x, style="List Bullet")
    doc.add_heading("Related Work", 1)
    for p in sec["related_work"]:
        doc.add_paragraph(f"{p.get('title')} — methods: {', '.join(p.get('methods', [])) or '-'}; datasets: {', '.join(p.get('datasets', [])) or '-'}")
    doc.add_heading("Method / Project Evidence", 1)
    ms = sec["method"]["project_summary"]
    doc.add_paragraph(f"Repo: {ms.get('repo_url') or '-'}; Commit: {ms.get('commit') or '-'}")
    doc.add_paragraph(json.dumps(ms.get("detected", {}), ensure_ascii=False))
    doc.add_heading("Candidate Contributions (needs validation)", 1)
    for c in sec["contributions_candidate"]: doc.add_paragraph(c, style="List Bullet")
    doc.add_heading("Experiments and Results", 1)
    doc.add_paragraph(sec["experiments_and_results"]["status"])
    for r in sec["experiments_and_results"]["required"]: doc.add_paragraph(f"TODO: {r}", style="List Bullet")
    doc.add_heading("Limitations", 1)
    for x in sec["limitations"]: doc.add_paragraph(x, style="List Bullet")
    doc.add_heading("Reproducibility Checklist", 1)
    for x in sec["reproducibility_checklist"]: doc.add_paragraph(x, style="List Bullet")
    doc.add_heading("Next Actions", 1)
    for a in draft.get("next_actions", []): doc.add_paragraph(a, style="List Bullet")
    buf = io.BytesIO(); doc.save(buf); return buf.getvalue()


def zip_bundle(draft: dict[str, Any], bib: str, analysis: dict[str, Any] | None = None) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("draft.md", markdown_draft(draft))
        z.writestr("draft.tex", latex_draft(draft))
        z.writestr("references.bib", bib)
        z.writestr("evidence_and_analysis.json", json.dumps(analysis or {}, indent=2, ensure_ascii=False))
        z.writestr("README.txt", "ATLAS research package. Complete TODOs and verify claims/experiments before submission.")
    return buf.getvalue()
