from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parents[3]
DATA_DIR = BASE_DIR / "data"
STATE_PATH = DATA_DIR / "atlas_state.json"


def _default_state() -> dict[str, Any]:
    return {"projects": {}, "papers": {}, "experiments": {}, "evidence": {}, "shares": {}, "jobs": {}, "reviews": {}}


def _engine():
    dsn = os.getenv("ATLAS_DATABASE_URL")
    if not dsn:
        return None
    try:
        from sqlalchemy import create_engine, text  # type: ignore

        eng = create_engine(dsn, pool_pre_ping=True)
        with eng.begin() as conn:
            conn.execute(text("CREATE TABLE IF NOT EXISTS atlas_state (id INTEGER PRIMARY KEY, payload TEXT NOT NULL, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)"))
        return eng
    except Exception:
        return None


def load_state() -> dict[str, Any]:
    eng = _engine()
    if eng is not None:
        try:
            from sqlalchemy import text  # type: ignore
            with eng.connect() as conn:
                row = conn.execute(text("SELECT payload FROM atlas_state WHERE id = 1")).fetchone()
            if row:
                data = json.loads(row[0])
                for k, v in _default_state().items():
                    data.setdefault(k, v)
                return data
            state = _default_state()
            save_state(state)
            return state
        except Exception:
            pass
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    if not STATE_PATH.exists():
        state = _default_state()
        save_state(state)
        return state
    try:
        data = json.loads(STATE_PATH.read_text(encoding="utf-8"))
        for k, v in _default_state().items():
            data.setdefault(k, v)
        return data
    except Exception:
        state = _default_state()
        save_state(state)
        return state


def save_state(state: dict[str, Any]) -> None:
    eng = _engine()
    payload = json.dumps(state, ensure_ascii=False, default=str)
    if eng is not None:
        try:
            from sqlalchemy import text  # type: ignore
            with eng.begin() as conn:
                conn.execute(text("DELETE FROM atlas_state WHERE id = 1"))
                conn.execute(text("INSERT INTO atlas_state (id, payload) VALUES (1, :p)"), {"p": payload})
            return
        except Exception:
            pass
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    STATE_PATH.write_text(payload, encoding="utf-8")


def backend_name() -> str:
    return "postgres" if _engine() is not None else "json-file"
