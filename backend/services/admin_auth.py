"""
Admin auth — completely separate from user accounts.

One shared admin password (from ADMIN_PASSWORD env var) gates a read-only
dashboard at /admin. Sessions are held in memory — uvicorn --reload will
log the admin out, but that's fine.
"""

import os
import secrets
from typing import Set


_ADMIN_SESSIONS: Set[str] = set()


def get_admin_password() -> str:
    return os.environ.get("ADMIN_PASSWORD", "")


def is_admin_enabled() -> bool:
    return bool(get_admin_password())


def verify_admin_password(password: str) -> bool:
    expected = get_admin_password()
    if not expected:
        return False
    return secrets.compare_digest(password, expected)


def create_admin_session() -> str:
    token = secrets.token_urlsafe(32)
    _ADMIN_SESSIONS.add(token)
    return token


def is_valid_admin_session(token: str | None) -> bool:
    if not token:
        return False
    return token in _ADMIN_SESSIONS


def invalidate_admin_session(token: str) -> None:
    _ADMIN_SESSIONS.discard(token)
