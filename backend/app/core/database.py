from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Iterable, Optional

import aiosqlite


SCHEMA_SQL = """
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS ideas (
    id TEXT PRIMARY KEY,
    content TEXT NOT NULL,
    raw_text TEXT NOT NULL,
    target_file TEXT NOT NULL DEFAULT 'inbox.md',
    matched_rule TEXT NOT NULL DEFAULT 'Sin coincidencia (inbox)',
    status TEXT NOT NULL DEFAULT 'inbox',
    source TEXT NOT NULL DEFAULT 'text',
    triaged_by_batch INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS idea_tags (
    idea_id TEXT NOT NULL,
    tag TEXT NOT NULL,
    PRIMARY KEY (idea_id, tag),
    FOREIGN KEY (idea_id) REFERENCES ideas(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_idea_tags_tag ON idea_tags(tag);

CREATE TABLE IF NOT EXISTS services (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    command TEXT NOT NULL,
    cwd TEXT NOT NULL,
    auto_start INTEGER NOT NULL DEFAULT 0,
    policy TEXT NOT NULL DEFAULT 'on-demand',
    idle_ttl_seconds INTEGER NOT NULL DEFAULT 300,
    source TEXT NOT NULL DEFAULT 'manual',
    manifest_path TEXT
);

CREATE TABLE IF NOT EXISTS career_tracks (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    completed_steps INTEGER NOT NULL DEFAULT 0,
    total_steps INTEGER NOT NULL DEFAULT 8,
    current_milestone TEXT NOT NULL,
    milestones_json TEXT NOT NULL,
    streak_days INTEGER NOT NULL DEFAULT 1,
    is_active INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS kv_state (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp TEXT NOT NULL,
    actor TEXT NOT NULL,
    level INTEGER NOT NULL,
    action TEXT NOT NULL,
    status TEXT NOT NULL,
    summary TEXT NOT NULL
);
"""


class Database:
    """Async SQLite wrapper using parameterized queries exclusively."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self._conn: Optional[aiosqlite.Connection] = None

    async def connect(self) -> None:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = await aiosqlite.connect(str(self.db_path))
        self._conn.row_factory = aiosqlite.Row
        await self._conn.executescript(SCHEMA_SQL)
        await self._conn.commit()

    async def close(self) -> None:
        if self._conn is not None:
            await self._conn.close()
            self._conn = None

    @property
    def conn(self) -> aiosqlite.Connection:
        if self._conn is None:
            raise RuntimeError("Database is not connected.")
        return self._conn

    async def execute(
        self, sql: str, params: Iterable[Any] = ()
    ) -> aiosqlite.Cursor:
        cursor = await self.conn.execute(sql, tuple(params))
        await self.conn.commit()
        return cursor

    async def fetchone(
        self, sql: str, params: Iterable[Any] = ()
    ) -> Optional[dict[str, Any]]:
        cursor = await self.conn.execute(sql, tuple(params))
        row = await cursor.fetchone()
        await cursor.close()
        return dict(row) if row is not None else None

    async def fetchall(
        self, sql: str, params: Iterable[Any] = ()
    ) -> list[dict[str, Any]]:
        cursor = await self.conn.execute(sql, tuple(params))
        rows = await cursor.fetchall()
        await cursor.close()
        return [dict(row) for row in rows]

    async def get_kv(self, key: str, default: Any = None) -> Any:
        row = await self.fetchone(
            "SELECT value_json FROM kv_state WHERE key = ?", (key,)
        )
        if row is None:
            return default
        try:
            return json.loads(row["value_json"])
        except json.JSONDecodeError:
            return default

    async def set_kv(self, key: str, value: Any) -> None:
        await self.execute(
            """
            INSERT INTO kv_state (key, value_json)
            VALUES (?, ?)
            ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
            """,
            (key, json.dumps(value)),
        )

    async def append_audit(
        self,
        *,
        timestamp: str,
        actor: str,
        level: int,
        action: str,
        status: str,
        summary: str,
    ) -> None:
        await self.execute(
            """
            INSERT INTO audit_log (timestamp, actor, level, action, status, summary)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (timestamp, actor, level, action, status, summary[:240]),
        )
