"""
Per-user upload quota tracking.

Each successful /api/upload appends one row to `upload_log`. We count rows
since UTC midnight to enforce the daily limit. The log is append-only —
deleting a paper does NOT free quota, so users can't game the limit by
uploading, deleting, and re-uploading.
"""

from datetime import datetime, timezone, timedelta
from typing import Tuple

from services.db import get_conn

DAILY_UPLOAD_LIMIT = 50


def _start_of_utc_day() -> str:
    now = datetime.now(timezone.utc)
    return now.replace(hour=0, minute=0, second=0, microsecond=0).isoformat()


def _next_utc_midnight_iso() -> str:
    now = datetime.now(timezone.utc)
    tomorrow = (now + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    return tomorrow.isoformat()


def count_uploads_today(user_id: int) -> int:
    conn = get_conn()
    try:
        row = conn.execute(
            "SELECT COUNT(*) AS n FROM upload_log WHERE user_id = ? AND created_at >= ?",
            (user_id, _start_of_utc_day()),
        ).fetchone()
        return int(row["n"]) if row else 0
    finally:
        conn.close()


def record_upload(user_id: int) -> None:
    conn = get_conn()
    try:
        conn.execute(
            "INSERT INTO upload_log (user_id, created_at) VALUES (?, ?)",
            (user_id, datetime.now(timezone.utc).isoformat()),
        )
        conn.commit()
    finally:
        conn.close()


def get_usage_summary(user_id: int) -> dict:
    used = count_uploads_today(user_id)
    return {
        "used":      used,
        "limit":     DAILY_UPLOAD_LIMIT,
        "remaining": max(0, DAILY_UPLOAD_LIMIT - used),
        "resets_at": _next_utc_midnight_iso(),
    }


def check_and_reserve_quota(user_id: int) -> Tuple[bool, dict]:
    """
    Returns (allowed, summary). If allowed is False, the caller must reject
    the upload — no state is mutated.
    """
    summary = get_usage_summary(user_id)
    return summary["remaining"] > 0, summary
