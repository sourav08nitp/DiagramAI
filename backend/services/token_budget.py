"""
System-wide OpenAI token budget, enforced daily (UTC).

Uses a soft-reserve pattern:

1. Before an OpenAI call we open an IMMEDIATE (write-locking) transaction,
   check today's SUM(total_tokens), and if adding an estimate would exceed
   the budget we reject with 429 immediately. If accepted, we INSERT a
   'reserved' row holding the estimate and commit — the lock is released.
2. We then call OpenAI. On success we settle the reservation by updating
   the row with the actual usage values. On failure we delete the
   reservation so the quota is released.

Concurrent uploads serialize only at the (fast) INSERT step; the slow
OpenAI call runs without holding any DB lock.
"""

import os
from datetime import datetime, timezone, timedelta
from typing import Optional

from services.db import get_conn

DEFAULT_DAILY_TOKEN_BUDGET = 2_500_000
UPLOAD_RESERVATION_TOKENS  = 5_000   # safe upper bound for GPT-4o Vision on 1 image


def get_daily_budget() -> int:
    try:
        return int(os.environ.get("DAILY_TOKEN_BUDGET", DEFAULT_DAILY_TOKEN_BUDGET))
    except ValueError:
        return DEFAULT_DAILY_TOKEN_BUDGET


def _start_of_utc_day() -> str:
    now = datetime.now(timezone.utc)
    return now.replace(hour=0, minute=0, second=0, microsecond=0).isoformat()


def _next_utc_midnight_iso() -> str:
    now = datetime.now(timezone.utc)
    tomorrow = (now + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    return tomorrow.isoformat()


def _sum_today(conn) -> int:
    row = conn.execute(
        "SELECT COALESCE(SUM(total_tokens), 0) AS s FROM token_usage_log WHERE created_at >= ?",
        (_start_of_utc_day(),),
    ).fetchone()
    return int(row["s"]) if row else 0


def get_system_usage() -> dict:
    limit = get_daily_budget()
    conn = get_conn()
    try:
        used = _sum_today(conn)
    finally:
        conn.close()
    remaining = max(0, limit - used)
    percent = round((used / limit) * 100, 1) if limit > 0 else 0.0
    return {
        "used":      used,
        "limit":     limit,
        "remaining": remaining,
        "percent":   percent,
        "locked":    used >= limit,
        "resets_at": _next_utc_midnight_iso(),
    }


def reserve_tokens(
    user_id: Optional[int],
    endpoint: str,
    estimate: int = UPLOAD_RESERVATION_TOKENS,
) -> Optional[int]:
    """
    Atomically check the daily budget and insert a reservation row.

    Returns the new row's id on success, or None if reserving would exceed
    the budget.
    """
    limit = get_daily_budget()
    now = datetime.now(timezone.utc).isoformat()

    conn = get_conn()
    try:
        # IMMEDIATE grabs a write lock upfront so SELECT+INSERT is atomic
        # against other reserve() calls.
        conn.execute("BEGIN IMMEDIATE")
        try:
            used = _sum_today(conn)
            if used + estimate > limit:
                conn.execute("ROLLBACK")
                return None

            cur = conn.execute(
                """
                INSERT INTO token_usage_log
                    (user_id, endpoint, model, prompt_tokens, completion_tokens,
                     total_tokens, status, created_at)
                VALUES (?, ?, '', 0, 0, ?, 'reserved', ?)
                """,
                (user_id, endpoint, estimate, now),
            )
            conn.execute("COMMIT")
            return cur.lastrowid
        except Exception:
            conn.execute("ROLLBACK")
            raise
    finally:
        conn.close()


def settle_reservation(
    row_id: int,
    model: str,
    prompt_tokens: int,
    completion_tokens: int,
    total_tokens: int,
) -> None:
    """Update a reservation row with the actual usage from the API response."""
    conn = get_conn()
    try:
        conn.execute(
            """
            UPDATE token_usage_log
            SET model             = ?,
                prompt_tokens     = ?,
                completion_tokens = ?,
                total_tokens      = ?,
                status            = 'settled'
            WHERE id = ?
            """,
            (model or "", int(prompt_tokens or 0), int(completion_tokens or 0),
             int(total_tokens or 0), row_id),
        )
        conn.commit()
    finally:
        conn.close()


def release_reservation(row_id: int) -> None:
    """Delete a reservation row — call this when the API call failed."""
    conn = get_conn()
    try:
        conn.execute("DELETE FROM token_usage_log WHERE id = ?", (row_id,))
        conn.commit()
    finally:
        conn.close()


def get_admin_stats() -> dict:
    """
    Full admin dashboard snapshot:
      - system_usage: same as get_system_usage()
      - totals:       tokens today + all-time, upload counts, user counts
      - users:        per-user breakdown (tokens today + all-time, uploads today)
    """
    start = _start_of_utc_day()
    conn = get_conn()
    try:
        total_users = conn.execute("SELECT COUNT(*) AS n FROM users").fetchone()["n"]

        tokens_today_row = conn.execute(
            "SELECT COALESCE(SUM(total_tokens), 0) AS s FROM token_usage_log WHERE created_at >= ?",
            (start,),
        ).fetchone()
        tokens_all_time_row = conn.execute(
            "SELECT COALESCE(SUM(total_tokens), 0) AS s FROM token_usage_log"
        ).fetchone()

        uploads_today_row = conn.execute(
            "SELECT COUNT(*) AS n FROM upload_log WHERE created_at >= ?",
            (start,),
        ).fetchone()
        uploads_all_time_row = conn.execute(
            "SELECT COUNT(*) AS n FROM upload_log"
        ).fetchone()

        user_rows = conn.execute(
            """
            SELECT
                u.id,
                u.email,
                u.created_at AS registered_at,
                COALESCE((
                    SELECT SUM(total_tokens) FROM token_usage_log
                    WHERE user_id = u.id AND created_at >= ?
                ), 0) AS tokens_today,
                COALESCE((
                    SELECT SUM(total_tokens) FROM token_usage_log
                    WHERE user_id = u.id
                ), 0) AS tokens_all_time,
                COALESCE((
                    SELECT COUNT(*) FROM upload_log
                    WHERE user_id = u.id AND created_at >= ?
                ), 0) AS uploads_today,
                COALESCE((
                    SELECT COUNT(*) FROM upload_log
                    WHERE user_id = u.id
                ), 0) AS uploads_all_time
            FROM users u
            ORDER BY tokens_today DESC, u.id ASC
            """,
            (start, start),
        ).fetchall()

        orphan_tokens_row = conn.execute(
            "SELECT COALESCE(SUM(total_tokens), 0) AS s FROM token_usage_log WHERE user_id IS NULL"
        ).fetchone()
    finally:
        conn.close()

    return {
        "system_usage":     get_system_usage(),
        "totals": {
            "users":             int(total_users),
            "tokens_today":      int(tokens_today_row["s"]),
            "tokens_all_time":   int(tokens_all_time_row["s"]),
            "uploads_today":     int(uploads_today_row["n"]),
            "uploads_all_time":  int(uploads_all_time_row["n"]),
            "orphan_tokens":     int(orphan_tokens_row["s"]),
        },
        "users": [
            {
                "id":              row["id"],
                "email":           row["email"],
                "registered_at":   row["registered_at"],
                "tokens_today":    int(row["tokens_today"]),
                "tokens_all_time": int(row["tokens_all_time"]),
                "uploads_today":   int(row["uploads_today"]),
                "uploads_all_time":int(row["uploads_all_time"]),
            }
            for row in user_rows
        ],
    }
