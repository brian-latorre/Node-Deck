#!/usr/bin/env python3
"""Standalone read-only CLI to query NodeDeck SQLite ideas with minimal tokens.

Usage:
  python backend/scripts/query_ideas.py --tag minecraft --limit 20
  python backend/scripts/query_ideas.py --status inbox --json
"""
from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from pathlib import Path
from typing import Any


def resolve_default_db_path() -> Path:
    repo_root = Path(__file__).resolve().parents[2]
    return repo_root / "backend" / "data" / "nodedeck.db"


def query_ideas(
    *,
    db_path: Path,
    tag: str | None = None,
    status: str | None = None,
    limit: int = 30,
) -> list[dict[str, Any]]:
    if not db_path.exists():
        return []

    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    try:
        clauses: list[str] = []
        params: list[Any] = []

        if tag and tag.lower() not in ("all", "todas"):
            clean_tag = tag.lstrip("#").strip().lower()
            if clean_tag == "inbox":
                clauses.append("i.status = 'inbox'")
            else:
                clauses.append(
                    "EXISTS (SELECT 1 FROM idea_tags t WHERE t.idea_id = i.id AND lower(t.tag) = ?)"
                )
                params.append(clean_tag)

        if status:
            clauses.append("lower(i.status) = ?")
            params.append(status.strip().lower())

        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        clamped_limit = max(1, min(200, int(limit)))
        params.append(clamped_limit)

        rows = conn.execute(
            f"""
            SELECT i.id, i.content, i.status, i.created_at, i.source
            FROM ideas i
            {where_sql}
            ORDER BY i.rowid DESC
            LIMIT ?
            """,
            params,
        ).fetchall()

        results: list[dict[str, Any]] = []
        for row in rows:
            tag_rows = conn.execute(
                "SELECT tag FROM idea_tags WHERE idea_id = ? ORDER BY tag ASC",
                (row["id"],),
            ).fetchall()
            tags = [str(t["tag"]) for t in tag_rows]
            results.append(
                {
                    "id": str(row["id"]),
                    "text": str(row["content"]),
                    "tags": tags,
                    "status": str(row["status"]),
                    "createdAt": str(row["created_at"]),
                    "source": str(row["source"]),
                }
            )
        return results
    finally:
        conn.close()


def format_compact_markdown(items: list[dict[str, Any]], tag: str | None = None) -> str:
    header = f"# Ideas ({'#' + tag.lstrip('#') if tag and tag not in ('all', 'todas') else 'todas'})"
    if not items:
        return f"{header}\n(sin resultados)"

    lines = [header]
    for item in items:
        tags_str = " ".join(f"#{t}" for t in item["tags"]) if item["tags"] else "#inbox"
        lines.append(f"- {item['text']} [{tags_str}] ({item['createdAt']})")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Consulta ideas de NodeDeck desde SQLite en formato compacto."
    )
    parser.add_argument("--db", type=Path, default=resolve_default_db_path())
    parser.add_argument("--tag", type=str, default=None, help="Filtrar por etiqueta (sin #)")
    parser.add_argument("--status", type=str, default=None, help="inbox | categorized")
    parser.add_argument("--limit", type=int, default=30, help="Máximo de notas (1-200)")
    parser.add_argument("--json", action="store_true", dest="as_json", help="Salida JSON compacta")
    args = parser.parse_args(argv)

    items = query_ideas(
        db_path=args.db,
        tag=args.tag,
        status=args.status,
        limit=args.limit,
    )

    if args.as_json:
        print(json.dumps(items, ensure_ascii=False, separators=(",", ":")))
    else:
        print(format_compact_markdown(items, tag=args.tag))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
