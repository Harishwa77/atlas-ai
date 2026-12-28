from __future__ import annotations

import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any, Callable

from .storage import load_state, save_state

_EXECUTOR = ThreadPoolExecutor(max_workers=3, thread_name_prefix="atlas-job")


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def submit_job(state: dict[str, Any], kind: str, fn: Callable[[], Any]) -> dict[str, Any]:
    job_id = "job_" + uuid.uuid4().hex[:10]
    job = {"id": job_id, "kind": kind, "status": "queued", "created_at": utc_now(), "result": None, "error": None}
    state.setdefault("jobs", {})[job_id] = job
    save_state(state)

    def runner():
        try:
            job["status"] = "running"
            result = fn()
            job["result"] = result
            job["status"] = "completed"
        except Exception as e:
            job["error"] = str(e)
            job["status"] = "failed"
        finally:
            job["completed_at"] = utc_now()
            fresh = load_state()
            fresh.setdefault("jobs", {})[job_id] = job
            save_state(fresh)

    _EXECUTOR.submit(runner)
    return job


def get_job(state: dict[str, Any], job_id: str) -> dict[str, Any] | None:
    return (state.get("jobs") or {}).get(job_id)
