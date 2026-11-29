from __future__ import annotations

import re
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Optional

from app.config import Settings
from app.core.database import Database
from app.core.event_bus import EventBus

HASHTAG_RE = re.compile(r"(?:^|\s)#([a-zA-Z0-9][a-zA-Z0-9_-]{0,39})(?=\s|$|[.,;:!?])")

TAG_TO_FILE_MAP: dict[str, str] = {
    "mc": "minecraft.md",
    "minecraft": "minecraft.md",
    "packwiz": "minecraft.md",
    "web": "web.md",
    "react": "web.md",
    "api": "web.md",
    "fastapi": "web.md",
    "study": "career.md",
    "career": "career.md",
    "estudio": "career.md",
    "entrevista": "career.md",
    "deck": "nodedeck.md",
    "nodedeck": "nodedeck.md",
    "mcp": "nodedeck.md",
}


def classify_idea_zero_token(
    raw_text: str,
    discovered_project_slugs: dict[str, str],
) -> tuple[str, list[str], str, str]:
    """Deterministic multi-tag classifier using explicit #tags and dynamic project slugs."""
    trimmed = raw_text.strip()
    extracted = [match.group(1).lower() for match in HASHTAG_RE.finditer(trimmed)]

    tags: list[str] = []
    for tag in extracted:
        if tag not in tags:
            tags.append(tag)

    matched_rules: list[str] = []
    if tags:
        matched_rules.append("Prefijo " + " ".join(f"#{t}" for t in tags))

    # Strip explicit #tags from display cleanText while preserving readable sentence.
    clean_text = HASHTAG_RE.sub(" ", trimmed)
    clean_text = re.sub(r"\s+", " ", clean_text).strip() or trimmed

    # Dynamically match against folder slugs discovered by ProjectScanner.
    lower_text = trimmed.lower()
    for slug, folder_name in discovered_project_slugs.items():
        if len(slug) < 3:
            continue
        pattern = re.compile(
            rf"(^|[^a-z0-9áéíóúñ]){re.escape(slug)}($|[^a-z0-9áéíóúñ])",
            re.IGNORECASE,
        )
        if pattern.search(lower_text):
            if slug not in tags:
                tags.append(slug)
                matched_rules.append(f'Proyecto "{folder_name}"')

    if not tags:
        tags = ["inbox"]
        matched_rule = "Sin coincidencia (inbox)"
        target_file = "inbox.md"
        return clean_text, tags, target_file, matched_rule

    target_file = "inbox.md"
    for tag in tags:
        if tag in TAG_TO_FILE_MAP:
            target_file = TAG_TO_FILE_MAP[tag]
            break
    if target_file == "inbox.md" and tags != ["inbox"]:
        # Non-inbox dynamic tag (e.g., #node-red or discovered project slug)
        target_file = f"{tags[0]}.md"

    matched_rule = " · ".join(matched_rules) if matched_rules else "Etiqueta local"
    return clean_text, tags, target_file, matched_rule


class IdeasEngine:
    """SQLite multi-tag ideas store with zero-token router and append-only Obsidian mirror."""

    def __init__(
        self,
        *,
        settings: Settings,
        db: Database,
        event_bus: EventBus,
        slug_provider: Callable[[], dict[str, str]],
    ) -> None:
        self.settings = settings
        self.db = db
        self.event_bus = event_bus
        self._slug_provider = slug_provider

    async def capture_idea(
        self,
        *,
        text: str,
        source: str = "text",
    ) -> dict[str, Any]:
        raw_text = text.strip()
        if not raw_text:
            raise ValueError("La idea no puede estar vacía.")

        safe_source = "voice" if source == "voice" else "text"
        discovered_slugs = self._slug_provider()
        clean_text, tags, target_file, matched_rule = classify_idea_zero_token(
            raw_text, discovered_slugs
        )

        idea_id = f"idea-{uuid.uuid4().hex[:10]}"
        created_at = datetime.now().strftime("%Y-%m-%d %H:%M")
        status = "inbox" if tags == ["inbox"] else "categorized"

        obsidian_synced = self._append_to_obsidian_daily(
            tags=tags, content=clean_text
        )

        await self.db.execute(
            """
            INSERT INTO ideas
                (id, content, raw_text, target_file, matched_rule, status, source, triaged_by_batch, obsidian_synced, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
            """,
            (
                idea_id,
                clean_text,
                raw_text,
                target_file,
                matched_rule,
                status,
                safe_source,
                1 if obsidian_synced else 0,
                created_at,
            ),
        )

        for tag in tags:
            await self.db.execute(
                "INSERT OR IGNORE INTO idea_tags (idea_id, tag) VALUES (?, ?)",
                (idea_id, tag),
            )

        note = {
            "id": idea_id,
            "rawText": raw_text,
            "cleanText": clean_text,
            "targetFile": target_file,
            "matchedRule": matched_rule,
            "tags": tags,
            "status": status,
            "createdAt": created_at,
            "source": safe_source,
            "triagedByBatch": False,
            "obsidianSynced": obsidian_synced,
        }

        await self.event_bus.publish(
            "idea_added",
            {"idea": note, "ideas": await self.get_ideas(limit=100)},
        )
        return note

    def _append_to_obsidian_daily(self, *, tags: list[str], content: str) -> bool:
        daily_dir = self.settings.obsidian_daily_dir
        if daily_dir is None or not daily_dir.exists() or not daily_dir.is_dir():
            return False

        today_file = daily_dir / f"{datetime.now().strftime('%Y-%m-%d')}.md"
        tag_prefix = " ".join(f"#{tag}" for tag in tags)
        line = f"- [ ] {tag_prefix} {content}\n"
        try:
            with today_file.open("a", encoding="utf-8") as handle:
                handle.write(line)
            return True
        except OSError:
            # Append-only mirror must never break primary SQLite capture.
            return False

    async def get_ideas(
        self,
        *,
        tag: Optional[str] = None,
        status: Optional[str] = None,
        limit: int = 50,
    ) -> list[dict[str, Any]]:
        clamped_limit = max(1, min(100, int(limit)))
        clauses: list[str] = []
        params: list[Any] = []

        if tag and tag.strip():
            clauses.append(
                "EXISTS (SELECT 1 FROM idea_tags t WHERE t.idea_id = i.id AND t.tag = ?)"
            )
            params.append(tag.strip().lower().lstrip("#"))

        if status and status.strip() and status.strip().lower() != "all":
            clauses.append("i.status = ?")
            params.append(status.strip().lower())

        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        params.append(clamped_limit)

        rows = await self.db.fetchall(
            f"""
            SELECT i.*
            FROM ideas i
            {where_sql}
            ORDER BY i.created_at DESC, i.rowid DESC
            LIMIT ?
            """,
            params,
        )

        if not rows:
            return []

        ids = [str(row["id"]) for row in rows]
        placeholders = ",".join("?" for _ in ids)
        tag_rows = await self.db.fetchall(
            f"SELECT idea_id, tag FROM idea_tags WHERE idea_id IN ({placeholders}) ORDER BY tag ASC",
            ids,
        )
        tags_by_id: dict[str, list[str]] = {idea_id: [] for idea_id in ids}
        for tr in tag_rows:
            tags_by_id[str(tr["idea_id"])].append(str(tr["tag"]))

        return [
            {
                "id": str(row["id"]),
                "rawText": str(row["raw_text"]),
                "cleanText": str(row["content"]),
                "targetFile": str(row["target_file"]),
                "matchedRule": str(row["matched_rule"]),
                "tags": tags_by_id.get(str(row["id"]), []),
                "status": str(row["status"]),
                "createdAt": str(row["created_at"]),
                "source": str(row["source"]),
                "triagedByBatch": bool(row["triaged_by_batch"]),
                "obsidianSynced": bool(row.get("obsidian_synced", 0)),
            }
            for row in rows
        ]

    async def delete_idea(self, idea_id: str) -> list[dict[str, Any]]:
        await self.db.execute("DELETE FROM ideas WHERE id = ?", (idea_id,))
        remaining = await self.get_ideas(limit=100)
        await self.event_bus.publish(
            "idea_deleted",
            {"ideaId": idea_id, "ideas": remaining},
        )
        return remaining

    async def batch_triage_inbox(self) -> dict[str, Any]:
        inbox_rows = await self.db.fetchall(
            "SELECT * FROM ideas WHERE status = 'inbox' OR target_file = 'inbox.md'"
        )
        moved = 0
        slugs = self._slug_provider()

        for row in inbox_rows:
            idea_id = str(row["id"])
            raw = str(row["raw_text"])
            _, tags, target_file, rule = classify_idea_zero_token(raw, slugs)

            if target_file == "inbox.md":
                lower = raw.lower()
                if any(k in lower for k in ("mundo", "servidor", "mod", "chunk", "respaldo")):
                    target_file = "minecraft.md"
                    tags = ["minecraft", "lote"]
                    rule = "Lote local (contexto juego)"
                elif any(k in lower for k in ("entrevista", "portafolio", "curso", "postular")):
                    target_file = "career.md"
                    tags = ["career", "lote"]
                    rule = "Lote local (estudio)"
                elif any(k in lower for k in ("ventana", "bandeja", "mcp", "guardia")):
                    target_file = "nodedeck.md"
                    tags = ["nodedeck", "lote"]
                    rule = "Lote local (escritorio)"
                else:
                    target_file = "web.md"
                    tags = ["web", "lote"]
                    rule = "Lote local (desarrollo)"

            await self.db.execute(
                """
                UPDATE ideas
                SET target_file = ?, matched_rule = ?, status = 'categorized', triaged_by_batch = 1
                WHERE id = ?
                """,
                (target_file, rule, idea_id),
            )
            await self.db.execute("DELETE FROM idea_tags WHERE idea_id = ?", (idea_id,))
            for tag in tags:
                await self.db.execute(
                    "INSERT OR IGNORE INTO idea_tags (idea_id, tag) VALUES (?, ?)",
                    (idea_id, tag),
                )
            moved += 1

        updated = await self.get_ideas(limit=100)
        await self.event_bus.publish("idea_added", {"ideas": updated})
        return {"updatedIdeas": updated, "movedCount": moved}
