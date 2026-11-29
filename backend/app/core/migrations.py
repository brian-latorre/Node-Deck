from __future__ import annotations

import logging
import sqlite3
from typing import Any

logger = logging.getLogger("nodedeck.migrations")

LATEST_SCHEMA_VERSION = 2

V1_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS ideas (
    id TEXT PRIMARY KEY,
    content TEXT NOT NULL,
    raw_text TEXT NOT NULL,
    target_file TEXT NOT NULL DEFAULT 'inbox.md',
    matched_rule TEXT NOT NULL DEFAULT 'Sin coincidencia (inbox)',
    status TEXT NOT NULL DEFAULT 'inbox',
    source TEXT NOT NULL DEFAULT 'text',
    triaged_by_batch INTEGER NOT NULL DEFAULT 0,
    obsidian_synced INTEGER NOT NULL DEFAULT 0,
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

V2_INDEXES_SQL = """
CREATE INDEX IF NOT EXISTS idx_ideas_status ON ideas(status);
CREATE INDEX IF NOT EXISTS idx_audit_log_timestamp ON audit_log(timestamp);
"""


async def get_user_version_async(conn: Any) -> int:
    cursor = await conn.execute("PRAGMA user_version")
    row = await cursor.fetchone()
    await cursor.close()
    return int(row[0]) if row else 0


async def run_migrations_async(conn: Any) -> int:
    """Apply incremental PRAGMA user_version migrations idempotently."""
    await conn.execute("PRAGMA journal_mode = WAL")
    await conn.execute("PRAGMA foreign_keys = ON")

    current = await get_user_version_async(conn)
    if current < 1:
        await conn.executescript(V1_SCHEMA_SQL)
        await conn.execute("PRAGMA user_version = 1")
        await conn.commit()
        current = 1
        logger.info("Applied SQLite migration v1 (base schema)")

    if current < 2:
        # Ensure all v1 tables exist even if upgrading from a partial pre-v2 schema.
        await conn.executescript(V1_SCHEMA_SQL)
        cursor = await conn.execute("PRAGMA table_info(ideas)")
        cols = {row[1] for row in await cursor.fetchall()}
        await cursor.close()
        if "obsidian_synced" not in cols:
            await conn.execute(
                "ALTER TABLE ideas ADD COLUMN obsidian_synced INTEGER NOT NULL DEFAULT 0"
            )
        await conn.executescript(V2_INDEXES_SQL)
        await conn.execute("PRAGMA user_version = 2")
        await conn.commit()
        current = 2
        logger.info("Applied SQLite migration v2 (obsidian_synced & indexes)")

    return current


def run_migrations_sync(conn: sqlite3.Connection) -> int:
    """Synchronous equivalent of run_migrations_async for maintenance and unit tests."""
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA foreign_keys = ON")

    row = conn.execute("PRAGMA user_version").fetchone()
    current = int(row[0]) if row else 0

    if current < 1:
        conn.executescript(V1_SCHEMA_SQL)
        conn.execute("PRAGMA user_version = 1")
        conn.commit()
        current = 1

    if current < 2:
        # Ensure all v1 tables exist even if upgrading from a partial pre-v2 schema.
        conn.executescript(V1_SCHEMA_SQL)
        cols = {r[1] for r in conn.execute("PRAGMA table_info(ideas)").fetchall()}
        if "obsidian_synced" not in cols:
            conn.execute(
                "ALTER TABLE ideas ADD COLUMN obsidian_synced INTEGER NOT NULL DEFAULT 0"
            )
        conn.executescript(V2_INDEXES_SQL)
        conn.execute("PRAGMA user_version = 2")
        conn.commit()
        current = 2

    return current
