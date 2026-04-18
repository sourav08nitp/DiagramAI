"""
Annotation storage — SQLite-backed, scoped to user_id.

Every read/write requires a user_id. A user can never access or even
probe the existence of another user's annotations.
"""

import json
from datetime import datetime
from typing import Optional, List

from services.db import get_conn


def save_annotation(image_id: str, user_id: int, data: dict) -> None:
    """
    Insert or update one annotation row owned by user_id.
    `data` is the dict shape used by the old JSON storage:
        {filename, original_name, provider, manually_corrected, questions: [...]}
    """
    filename     = data.get("filename", "")
    original     = data.get("original_name")
    provider     = data.get("provider")
    manual       = 1 if data.get("manually_corrected") else 0
    questions    = json.dumps(data.get("questions", []))
    now          = datetime.utcnow().isoformat()

    conn = get_conn()
    try:
        existing = conn.execute(
            "SELECT user_id FROM annotations WHERE image_id = ?",
            (image_id,),
        ).fetchone()

        if existing is None:
            conn.execute(
                """
                INSERT INTO annotations
                    (image_id, user_id, filename, original_name, provider,
                     manually_corrected, questions_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (image_id, user_id, filename, original, provider, manual, questions, now),
            )
        else:
            if existing["user_id"] != user_id:
                raise PermissionError("Annotation belongs to another user")
            conn.execute(
                """
                UPDATE annotations
                SET filename=?, original_name=?, provider=?,
                    manually_corrected=?, questions_json=?
                WHERE image_id=? AND user_id=?
                """,
                (filename, original, provider, manual, questions, image_id, user_id),
            )
        conn.commit()
    finally:
        conn.close()


def get_annotation(image_id: str, user_id: int) -> Optional[dict]:
    """
    Fetch one annotation, but only if it belongs to user_id.
    Returns the legacy dict shape (same keys as old JSON) or None.
    """
    conn = get_conn()
    try:
        row = conn.execute(
            """
            SELECT image_id, filename, original_name, provider,
                   manually_corrected, questions_json
            FROM annotations
            WHERE image_id = ? AND user_id = ?
            """,
            (image_id, user_id),
        ).fetchone()
    finally:
        conn.close()

    if not row:
        return None

    try:
        questions = json.loads(row["questions_json"])
    except Exception:
        questions = []

    return {
        "image_id":           row["image_id"],
        "filename":           row["filename"],
        "original_name":      row["original_name"],
        "provider":           row["provider"],
        "manually_corrected": bool(row["manually_corrected"]),
        "questions":          questions,
    }


def list_annotations(user_id: int) -> List[dict]:
    """Return lightweight summary rows for one user's papers."""
    conn = get_conn()
    try:
        rows = conn.execute(
            """
            SELECT image_id, original_name, questions_json
            FROM annotations
            WHERE user_id = ?
            ORDER BY created_at DESC
            """,
            (user_id,),
        ).fetchall()
    finally:
        conn.close()

    result = []
    for row in rows:
        try:
            qs = json.loads(row["questions_json"])
        except Exception:
            qs = []
        result.append({
            "image_id":       row["image_id"],
            "original_name":  row["original_name"],
            "question_count": len(qs),
        })
    return result


def delete_annotation(image_id: str, user_id: int) -> bool:
    conn = get_conn()
    try:
        cur = conn.execute(
            "DELETE FROM annotations WHERE image_id = ? AND user_id = ?",
            (image_id, user_id),
        )
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()


def list_user_image_ids(user_id: int) -> List[str]:
    """Return every image_id owned by user_id — used by delete-all."""
    conn = get_conn()
    try:
        rows = conn.execute(
            "SELECT image_id FROM annotations WHERE user_id = ?",
            (user_id,),
        ).fetchall()
        return [r["image_id"] for r in rows]
    finally:
        conn.close()


def delete_all_for_user(user_id: int) -> int:
    conn = get_conn()
    try:
        cur = conn.execute("DELETE FROM annotations WHERE user_id = ?", (user_id,))
        conn.commit()
        return cur.rowcount
    finally:
        conn.close()
