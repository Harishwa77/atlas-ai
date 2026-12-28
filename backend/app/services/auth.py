from __future__ import annotations

import os
import secrets
from typing import Any

from fastapi import HTTPException, Request


def api_token() -> str | None:
    return os.getenv("ATLAS_API_TOKEN") or None


def check_auth(request: Request) -> None:
    token = api_token()
    if not token:
        return
    supplied = request.headers.get("x-api-key") or request.headers.get("authorization", "").replace("Bearer ", "")
    if supplied != token:
        raise HTTPException(401, "Invalid or missing API key")


def new_share_id() -> str:
    return "shr_" + secrets.token_urlsafe(9)
