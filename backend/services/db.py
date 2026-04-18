"""
SQLite database for multi-user DiagramAI.

Schema:
- users:       registered accounts (email + bcrypt hash)
- sessions:    active login sessions, tied to a user_id
- annotations: one row per uploaded paper, scoped to user_id
"""

import os
import sqlite3
import threading
from typing import Optional

DB_PATH = os.path.join("data", "app.db")
os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)

_lock = threading.RLock()


def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


_SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    email          TEXT    UNIQUE NOT NULL,
    password_hash  TEXT    NOT NULL,
    created_at     TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    token       TEXT    PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at  TEXT    NOT NULL,
    expires_at  TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS annotations (
    image_id            TEXT    PRIMARY KEY,
    user_id             INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    filename            TEXT    NOT NULL,
    original_name       TEXT,
    provider            TEXT,
    manually_corrected  INTEGER NOT NULL DEFAULT 0,
    questions_json      TEXT    NOT NULL,
    created_at          TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS upload_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at  TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS token_usage_log (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id            INTEGER REFERENCES users(id) ON DELETE SET NULL,
    endpoint           TEXT    NOT NULL,
    model              TEXT    NOT NULL DEFAULT '',
    prompt_tokens      INTEGER NOT NULL DEFAULT 0,
    completion_tokens  INTEGER NOT NULL DEFAULT 0,
    total_tokens       INTEGER NOT NULL,
    status             TEXT    NOT NULL DEFAULT 'settled',
    created_at         TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_annotations_user       ON annotations(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user          ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_upload_log_user_time   ON upload_log(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_token_usage_created_at ON token_usage_log(created_at);
"""


def init_db() -> None:
    with _lock:
        conn = get_conn()
        try:
            conn.executescript(_SCHEMA)
            conn.commit()
        finally:
            conn.close()


# Auto-init on import
init_db()
