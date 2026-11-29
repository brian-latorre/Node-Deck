from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Iterable, Optional

import aiosqlite

from app.core.migrations import run_migrations_async


class Database:
    """Async SQLite wrapper using parameterized queries exclusively."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self._conn: Optional[aiosqlite.Connection] = None

    async def connect(self) -> None:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = await aiosqlite.connect(str(self.db_path))
        self._conn.row_factory = aiosqlite.Row
        await run_migrations_async(self._conn)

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
