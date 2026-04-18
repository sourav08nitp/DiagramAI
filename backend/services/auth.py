"""
Multi-user auth: bcrypt password hashing + DB-backed sessions.

Users register with email+password, sessions are random tokens tied to a user_id,
stored in SQLite so uvicorn --reload doesn't log everyone out.
"""

import re
import secrets
from datetime import datetime, timedelta
from typing import Optional

import bcrypt

from services.db import get_conn

SESSION_TTL_DAYS = 7
EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


# ── Password hashing ─────────────────────────────────────────────────────────

def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except Exception:
        return False


# ── Validation ───────────────────────────────────────────────────────────────

def normalize_email(email: str) -> str:
    return email.strip().lower()


def is_valid_email(email: str) -> bool:
    return bool(EMAIL_RE.match(email or ""))


def is_valid_password(password: str) -> bool:
    return isinstance(password, str) and len(password) >= 8


# ── Users ────────────────────────────────────────────────────────────────────

def create_user(email: str, password: str) -> dict:
    """
    Raises ValueError on validation / uniqueness errors.
    Returns {id, email} on success.
    """
    email = normalize_email(email)
    if not is_valid_email(email):
        raise ValueError("Invalid email address")
    if not is_valid_password(password):
        raise ValueError("Password must be at least 8 characters")

    conn = get_conn()
    try:
        existing = conn.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
        if existing:
            raise ValueError("An account with this email already exists")

        password_hash = hash_password(password)
        now = datetime.utcnow().isoformat()
        cur = conn.execute(
            "INSERT INTO users (email, password_hash, created_at) VALUES (?, ?, ?)",
            (email, password_hash, now),
        )
        conn.commit()
        return {"id": cur.lastrowid, "email": email}
    finally:
        conn.close()


def get_user_by_email(email: str) -> Optional[dict]:
    email = normalize_email(email)
    conn = get_conn()
    try:
        row = conn.execute(
            "SELECT id, email, password_hash FROM users WHERE email = ?",
            (email,),
        ).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def get_user_by_id(user_id: int) -> Optional[dict]:
    conn = get_conn()
    try:
        row = conn.execute(
            "SELECT id, email FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


# ── Sessions ─────────────────────────────────────────────────────────────────

def create_session(user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    now = datetime.utcnow()
    expires = now + timedelta(days=SESSION_TTL_DAYS)
    conn = get_conn()
    try:
        conn.execute(
            "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
            (token, user_id, now.isoformat(), expires.isoformat()),
        )
        conn.commit()
    finally:
        conn.close()
    return token


def get_user_by_session(token: Optional[str]) -> Optional[dict]:
    if not token:
        return None
    conn = get_conn()
    try:
        row = conn.execute(
            """
            SELECT u.id, u.email, s.expires_at
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token = ?
            """,
            (token,),
        ).fetchone()
        if not row:
            return None
        try:
            expires = datetime.fromisoformat(row["expires_at"])
        except Exception:
            return None
        if datetime.utcnow() > expires:
            # Expired — clean it up
            conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
            conn.commit()
            return None
        return {"id": row["id"], "email": row["email"]}
    finally:
        conn.close()


def invalidate_session(token: str) -> None:
    conn = get_conn()
    try:
        conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
        conn.commit()
    finally:
        conn.close()


def purge_expired_sessions() -> int:
    conn = get_conn()
    try:
        cur = conn.execute(
            "DELETE FROM sessions WHERE expires_at < ?",
            (datetime.utcnow().isoformat(),),
        )
        conn.commit()
        return cur.rowcount
    finally:
        conn.close()
