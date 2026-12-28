from __future__ import annotations

from typing import Any


def _norm(s: str) -> str:
    return s.lower().strip()


def _status_for_term(term: str, detected: list[str]) -> str:
    low = _norm(term)
    det = {_norm(d) for d in detected}
    if low in det:
        return "Implemented"
    for d in det:
        if low in d or d in low:
            return "Partial"
    return "Missing"


def _paper_ev(paper: dict[str, Any], term: str) -> dict[str, Any] | None:
    for e in paper.get("evidence", []):
        if term.lower() in (e.get("snippet", "") or "").lower() or term.lower() in (e.get("label", "") or "").lower():
            return e
    evs = paper.get("evidence") or []
    return evs[0] if evs else None


def _code_ev(repo_evidence: list[dict[str, Any]], term: str) -> dict[str, Any] | None:
    low = term.lower()
    for e in repo_evidence:
        label = (e.get("label") or "").lower()
        snippet = (e.get("snippet") or "").lower()
        if label.endswith(":" + low) or low in snippet:
            return e
    return None


def compare_project(project: dict[str, Any]) -> dict[str, Any]:
    papers: list[dict[str, Any]] = project.get("papers", [])
    repo: dict[str, Any] | None = project.get("repo_analysis")
    detected = (repo or {}).get("detected", {})
    repo_evidence = (repo or {}).get("evidence", [])
    signals = (repo or {}).get("signals", {})
    measured_results = project.get("measured_results") or []

    alignment: list[dict[str, Any]] = []
    gaps: list[dict[str, Any]] = []
    novelty: list[dict[str, Any]] = []

    for paper in papers:
        s = paper.get("summary", {})
        paper_title = paper.get("title", "Paper")
        for category, key, det_key in [
            ("method", "methods", "models"),
            ("dataset", "datasets", "datasets"),
            ("metric", "metrics", "metrics"),
            ("baseline", "baselines", "models"),
        ]:
            for term in s.get(key, []):
                status = _status_for_term(term, detected.get(det_key, [])) if repo else "Unclear"
                p_ev = _paper_ev(paper, term)
                c_ev = _code_ev(repo_evidence, term)
                conf = 0.82 if status == "Implemented" else 0.58 if status == "Partial" else 0.62 if status == "Missing" else 0.35
                alignment.append({
                    "paper": paper_title,
                    "category": category,
                    "item": term,
                    "status": status,
                    "confidence": conf,
                    "paper_evidence": p_ev,
                    "code_evidence": c_ev,
                    "note": "Heuristic name/signal match against repo evidence." if repo else "No repo connected; cannot verify implementation.",
                })
                if repo and status in {"Missing", "Partial"}:
                    gaps.append({
                        "priority": "P0" if category in {"metric", "dataset", "baseline"} else "P1",
                        "title": f"{status} {category}: {term}",
                        "why_it_matters": f"Paper '{paper_title}' references {term}; project evidence is {status.lower()}. This affects reproducibility/comparability.",
                        "suggested_action": f"Implement/document {term} and add a reproducible script + logged result for it.",
                        "evidence": [e for e in [p_ev, c_ev] if e],
                    })
                elif not repo:
                    gaps.append({
                        "priority": "P1",
                        "title": f"Unverified {category}: {term}",
                        "why_it_matters": f"Paper '{paper_title}' references {term}, but no project repo is connected to verify it.",
                        "suggested_action": "Connect a GitHub repo so ATLAS can verify whether this is implemented.",
                        "evidence": [e for e in [p_ev] if e],
                    })

    # Generic publication/reproducibility gaps
    if repo:
        checks = [
            ("has_readme", "P1", "Missing README", "Add a clear README (problem, setup, commands, expected results)."),
            ("has_eval_script", "P0", "Missing evaluation script", "Add an evaluation script that reports the paper metrics."),
            ("has_training_script", "P1", "Missing training script", "Add a runnable training pipeline for reproducibility."),
            ("has_requirements", "P1", "Missing dependency manifest", "Add requirements.txt/pyproject.toml/package.json."),
            ("has_tests", "P2", "Missing tests", "Add smoke/unit tests for core logic."),
            ("has_docker", "P2", "Missing containerization", "Add Dockerfile for reproducible deployment."),
        ]
        for key, prio, title, action in checks:
            if not signals.get(key):
                gaps.append({
                    "priority": prio,
                    "title": title,
                    "why_it_matters": f"Repository signal `{key}` was not detected.",
                    "suggested_action": action,
                    "evidence": [{"kind": "repo_signal", "locator": "repo analysis", "snippet": f"{key}=false", "label": key}],
                })
        # extra: no metrics detected at all
        if not detected.get("metrics"):
            gaps.append({
                "priority": "P0",
                "title": "No evaluation metrics detected in code",
                "why_it_matters": "A publishable paper needs measurable results; no common metric keywords were detected.",
                "suggested_action": "Add metric computation (e.g., accuracy/F1/RMSE) and log results to files.",
                "evidence": [{"kind": "repo_signal", "locator": "repo analysis", "snippet": "detected.metrics=[]", "label": "metrics"}],
            })

    # Novelty candidates: in repo but not in provided papers
    paper_terms = set()
    for paper in papers:
        s = paper.get("summary", {})
        for k in ["methods", "datasets", "metrics", "baselines"]:
            for t in s.get(k, []):
                paper_terms.add(_norm(t))
    if repo:
        for kind in ["models", "datasets", "metrics"]:
            for term in detected.get(kind, []):
                if _norm(term) not in paper_terms:
                    c_ev = _code_ev(repo_evidence, term)
                    novelty.append({
                        "title": f"Project includes {term}",
                        "type": "method" if kind == "models" else "evaluation" if kind == "metrics" else "data",
                        "confidence": 0.5,
                        "status": "potentially_novel_in_provided_corpus",
                        "description": f"'{term}' appears in the project but not in the provided papers. This may be a contribution or implementation detail; validate against broader literature.",
                        "validation_needed": "Compare against broader related work and run an ablation/benchmark showing impact.",
                        "evidence": [c_ev] if c_ev else [{"kind": "repo_signal", "locator": "repo analysis", "snippet": f"detected {kind} contains {term}", "label": kind}],
                    })
        # capability novelty
        cap_map = [
            ("has_docker", "Reproducible deployment setup", "system"),
            ("has_tests", "Automated test coverage", "system"),
            ("has_eval_script", "Automated evaluation pipeline", "evaluation"),
            ("has_training_script", "Automated training pipeline", "system"),
        ]
        for sig, label, ntype in cap_map:
            if signals.get(sig):
                novelty.append({
                    "title": label,
                    "type": ntype,
                    "confidence": 0.45,
                    "status": "potentially_novel_in_provided_corpus",
                    "description": f"Repo shows {label.lower()}. If related papers lack this, it can support a stronger reproducibility/systems contribution.",
                    "validation_needed": "Position this as an engineering contribution and measure its benefit (reproducibility, ease of use, runtime).",
                    "evidence": [{"kind": "repo_signal", "locator": "repo analysis", "snippet": f"{sig}=true", "label": sig}],
                })

    # Roadmap
    roadmap: list[dict[str, Any]] = []
    def add_roadmap(priority: str, goal: str, action: str, success: str):
        roadmap.append({"id": f"R{len(roadmap)+1}", "priority": priority, "goal": goal, "action": action, "success_criteria": success})

    # from gaps
    seen_actions = set()
    for g in gaps:
        key = g["title"]
        if key in seen_actions:
            continue
        seen_actions.add(key)
        add_roadmap(g["priority"], g["title"], g["suggested_action"], "Evidence added (code/config/log/metric) and alignment status updated.")
        if len(roadmap) >= 8:
            break
    # from novelty
    for n in novelty[:3]:
        add_roadmap("P1", f"Validate: {n['title']}", n["validation_needed"], "Measured comparison or literature-backed positioning documented.")
    # publishing actions
    add_roadmap("P0", "Create paper draft package", "Generate draft, then replace TODOs with measured results, related-work comparison, and citations.", "A complete draft with evidence-backed claims only.")
    add_roadmap("P1", "Broader novelty check", "Search arXiv/Scholar for similar methods and compare against at least 5 related works.", "Novelty section updated with explicit differentiation.")

    # Dedup gaps
    seen = set(); dedup_gaps = []
    for g in gaps:
        k = (g["title"], g.get("suggested_action"))
        if k in seen:
            continue
        seen.add(k); dedup_gaps.append(g)
    # sort by priority
    prio_order = {"P0": 0, "P1": 1, "P2": 2}
    dedup_gaps.sort(key=lambda x: prio_order.get(x.get("priority", "P2"), 9))
    roadmap.sort(key=lambda x: (prio_order.get(x.get("priority", "P2"), 9), x["id"]))

    # Readiness
    implemented = sum(1 for a in alignment if a["status"] == "Implemented")
    total_align = len(alignment) or 1
    coverage = implemented / total_align
    repo_score = (sum(1 for v in signals.values() if v) / max(len(signals), 1)) if repo else 0.0
    evidence_count = len(repo_evidence) + sum(len(p.get("evidence", [])) for p in papers)
    evidence_score = min(1.0, evidence_count / 25)
    readiness = round((0.45 * coverage + 0.35 * repo_score + 0.20 * evidence_score) * 100)

    project_review = None
    if repo:
        pros: list[str] = []
        cons: list[str] = []
        innovations: list[str] = []
        guidance: list[str] = []
        if signals.get("has_readme"):
            pros.append("The repository has a README that can establish the project’s scope and setup.")
        if detected.get("models"):
            pros.append("Model or method signals found: " + ", ".join(detected["models"][:6]) + ".")
        if detected.get("datasets"):
            pros.append("Dataset signals found: " + ", ".join(detected["datasets"][:6]) + ".")
        if detected.get("metrics"):
            pros.append("Evaluation metric signals found: " + ", ".join(detected["metrics"][:6]) + ".")
        if signals.get("has_tests"):
            pros.append("Test files are present, which helps support repeatable validation.")
        if signals.get("has_training_script"):
            pros.append("A training script appears to be present.")
        if signals.get("has_eval_script"):
            pros.append("An evaluation script appears to be present.")

        if not papers:
            cons.append("No research papers were supplied, so implementation alignment and novelty cannot be verified against a paper corpus.")
        if not measured_results:
            cons.append("No measured results were supplied; publication claims need reproducible experiments and reported measurements.")
        if not signals.get("has_eval_script"):
            cons.append("No evaluation script was detected; empirical claims may be hard to reproduce.")
        if not signals.get("has_tests"):
            cons.append("No test files were detected.")
        if not signals.get("has_requirements"):
            cons.append("No dependency manifest was detected, which makes setup less reproducible.")
        if not detected.get("metrics"):
            cons.append("No common evaluation metric names were detected in the scanned files.")
        if not pros:
            pros.append("The repository was inspected statically; add research and evaluation metadata to make its contribution easier to assess.")

        if detected.get("models") and detected.get("datasets"):
            innovations.append(
                "Test whether the repository’s combination of "
                + ", ".join(detected["models"][:3])
                + " and "
                + ", ".join(detected["datasets"][:3])
                + " yields a measurable improvement over published baselines. This is a candidate, not a novelty finding."
            )
        if signals.get("has_training_script") and signals.get("has_eval_script"):
            innovations.append("A reproducible end-to-end training and evaluation workflow may be a systems contribution if you measure its reliability or usability against prior tooling.")
        if not innovations:
            innovations.append("No defensible invention can be inferred from repository structure alone. Use the literature results to identify a specific, testable gap before claiming novelty.")

        guidance.extend([
            "Use the recent related-work results to define one precise research question and explain how the project differs from the closest studies.",
            "Reproduce at least one strong baseline under the same data splits and evaluation protocol; record code revision, environment, and random seeds.",
            "Run ablations for the proposed change and report measured results with uncertainty. Do not treat code presence or README claims as experimental evidence.",
            "Write the paper around a verified contribution, comparable results, limitations, and links to the code and data needed for reproduction.",
        ])
        project_review = {
            "pros": pros[:8],
            "cons": cons[:8],
            "possible_innovations": innovations[:6],
            "publication_guidance": guidance,
            "evidence_note": "Static repository signals are preliminary. Confirm each point in code and validate research claims against papers and measured experiments.",
        }

    return {
        "alignment": alignment,
        "gaps": dedup_gaps[:20],
        "novelty_candidates": novelty[:12],
        "roadmap": roadmap[:12],
        "readiness": {
            "score": readiness,
            "label": "Submission-ready" if readiness >= 80 else "Workshop-ready" if readiness >= 60 else "Prototype" if readiness >= 35 else "Idea",
            "breakdown": {
                "paper_alignment": round(coverage * 100),
                "repo_maturity": round(repo_score * 100),
                "evidence_density": round(evidence_score * 100),
            },
            "note": "Heuristic score for guidance; not a publication decision.",
        },
        "summary": {
            "implemented": sum(1 for a in alignment if a["status"] == "Implemented"),
            "partial": sum(1 for a in alignment if a["status"] == "Partial"),
            "missing": sum(1 for a in alignment if a["status"] == "Missing"),
            "unclear": sum(1 for a in alignment if a["status"] == "Unclear"),
            "evidence_count": evidence_count,
        },
        "project_review": project_review,
        "limitations": [
            "Novelty is assessed only against provided papers, not the full literature.",
            "Repo analysis is static/heuristic and does not execute untrusted project code.",
            "Missing evidence is reported as missing/unclear rather than assumed.",
            "PDF/text extraction may be incomplete; paste key sections for best results.",
        ],
    }
