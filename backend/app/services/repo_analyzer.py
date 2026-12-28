from __future__ import annotations

import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path
from typing import Any

KEYWORDS = {
    "models": ["gcn", "graphsage", "gat", "transformer", "resnet", "mlp", "cnn", "rnn", "lstm"],
    "datasets": ["cora", "citeseer", "pubmed", "mnist", "cifar", "imagenet", "squad", "glue"],
    "metrics": ["accuracy", "f1", "precision", "recall", "bleu", "rouge", "rmse", "mae", "auc"],
}
TEXT_EXTS = {".py", ".md", ".txt", ".json", ".yaml", ".yml", ".toml", ".cfg", ".ini", ".ipynb", ".ts", ".tsx", ".js"}
SKIP_DIRS = {".git", "node_modules", ".next", "__pycache__", "dist", "build", ".venv", "venv"}


def _safe_rmtree(path: Path) -> None:
    shutil.rmtree(path, ignore_errors=True)


def _read_text(path: Path, limit: int = 200_000) -> str:
    try:
        return path.read_bytes()[:limit].decode("utf-8", errors="ignore")
    except Exception:
        return ""


def analyze_local_repo(repo_dir: Path, url_label: str = "local upload") -> dict[str, Any]:
    files: list[Path] = []
    for p in repo_dir.rglob("*"):
        if not p.is_file():
            continue
        if any(part in SKIP_DIRS for part in p.parts):
            continue
        files.append(p)

    rel_files = [str(p.relative_to(repo_dir)).replace("\\", "/") for p in files]
    text_blobs: list[tuple[str, str]] = []
    for p in files:
        if p.suffix.lower() in TEXT_EXTS or p.name.lower() in {"readme", "dockerfile"}:
            text_blobs.append((str(p.relative_to(repo_dir)).replace("\\", "/"), _read_text(p)))

    readme_text = next((text for rel, text in text_blobs if Path(rel).name.lower().startswith("readme")), "")
    summary_lines: list[str] = []
    in_code = False
    for raw_line in readme_text.splitlines():
        line = raw_line.strip()
        if line.startswith("```"):
            in_code = not in_code
            continue
        if in_code or not line or line.startswith(("!", "<", "---", "===", "|")):
            continue
        line = __import__("re").sub(r"!?(\[([^\]]*)\])\([^)]*\)", r"\2", line)
        line = __import__("re").sub(r"[`*_#>]+", "", line).strip()
        if len(line) > 25:
            summary_lines.append(line)
        if len(summary_lines) >= 8:
            break
    research_summary = " ".join(summary_lines)[:1400]

    joined = "\n".join(t.lower() for _, t in text_blobs)
    detected = {kind: sorted({kw for kw in kws if __import__("re").search(rf"\b{__import__('re').escape(kw)}\b", joined)}) for kind, kws in KEYWORDS.items()}

    def has_name(*names: str) -> bool:
        lower = [f.lower() for f in rel_files]
        return any(any(name in f for name in names) for f in lower)

    import re
    evidence: list[dict[str, Any]] = []
    for rel, text in text_blobs:
        lower = text.lower()
        for kind, kws in KEYWORDS.items():
            for kw in kws:
                if re.search(rf"\b{re.escape(kw)}\b", lower):
                    for i, line in enumerate(text.splitlines(), start=1):
                        if re.search(rf"\b{re.escape(kw)}\b", line.lower()):
                            evidence.append({"kind": "code_ref", "locator": f"{rel}:{i}", "snippet": line.strip()[:240], "label": f"{kind}:{kw}"})
                            break
                    if len(evidence) > 80:
                        break
            if len(evidence) > 80:
                break
        if len(evidence) > 80:
            break

    commit_hash = None
    try:
        c = subprocess.run(["git", "-C", str(repo_dir), "rev-parse", "HEAD"], capture_output=True, text=True, timeout=5)
        if c.returncode == 0:
            commit_hash = c.stdout.strip()
    except Exception:
        pass

    return {
        "repo_url": url_label,
        "commit_hash": commit_hash,
        "file_count": len(rel_files),
        "files_sample": rel_files[:120],
        "research_summary": research_summary,
        "languages": sorted({Path(f).suffix.lstrip(".") for f in rel_files if Path(f).suffix}),
        "signals": {
            "has_readme": has_name("readme"),
            "has_tests": has_name("test", "tests/"),
            "has_training_script": has_name("train"),
            "has_eval_script": has_name("eval", "evaluate", "validation"),
            "has_docker": has_name("dockerfile", "docker-compose"),
            "has_notebook": any(f.endswith(".ipynb") for f in rel_files),
            "has_requirements": has_name("requirements.txt", "pyproject.toml", "package.json"),
        },
        "detected": detected,
        "evidence": evidence,
        "analysis_note": "Heuristic static analysis (no untrusted code executed).",
    }


def analyze_github_repo(repo_url: str) -> dict[str, Any]:
    if not repo_url.startswith(("https://github.com/", "http://github.com/")):
        raise ValueError("Only public GitHub URLs are supported")
    temp = Path(tempfile.mkdtemp(prefix="atlas_repo_"))
    repo_dir = temp / "repo"
    try:
        proc = subprocess.run(["git", "clone", "--depth", "1", repo_url, str(repo_dir)], capture_output=True, text=True, timeout=120)
        if proc.returncode != 0:
            err = (proc.stderr or proc.stdout).strip()[-800:]
            raise ValueError(f"git clone failed: {err or 'unknown error'}")
        return analyze_local_repo(repo_dir, repo_url)
    finally:
        _safe_rmtree(temp)


def analyze_zip_upload(content: bytes, filename: str = "project.zip") -> dict[str, Any]:
    """Safely extract and statically analyze a project ZIP archive."""
    temp = Path(tempfile.mkdtemp(prefix="atlas_zip_"))
    repo_dir = temp / "repo"
    repo_dir.mkdir(parents=True, exist_ok=True)
    try:
        import io
        with zipfile.ZipFile(io.BytesIO(content)) as z:
            max_files, max_bytes = 3000, 60 * 1024 * 1024
            total = 0
            for info in z.infolist():
                if info.is_dir():
                    continue
                if max_files <= 0 or total > max_bytes:
                    raise ValueError("ZIP exceeds file count/size limit (3000 files / 60 MB)")
                target = (repo_dir / info.filename).resolve()
                if not str(target).startswith(str(repo_dir.resolve())):
                    raise ValueError("Unsafe path in ZIP archive")
                target.parent.mkdir(parents=True, exist_ok=True)
                with z.open(info) as src, open(target, "wb") as dst:
                    shutil.copyfileobj(src, dst)
                total += info.file_size
                max_files -= 1
        return analyze_local_repo(repo_dir, f"zip:{filename}")
    finally:
        _safe_rmtree(temp)
