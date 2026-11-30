from __future__ import annotations

import json
import re
import uuid
from typing import Any, Optional

from app.core.database import Database
from app.core.event_bus import EventBus

CAREER_SEEDED_KEY = "career_seeded_v1"

DEFAULT_CAREER_TRACKS: list[dict[str, Any]] = [
    {
        "id": "track-fastapi",
        "name": "FastAPI & Backend",
        "completedSteps": 6,
        "totalSteps": 10,
        "currentMilestone": "WebSockets + tareas en segundo plano",
        "milestones": [
            "Rutas async y validación Pydantic v2",
            "Dependencias y ciclo de vida Lifespan",
            "SQLAlchemy 2.0 async con PostgreSQL",
            "Autenticación JWT y refresh tokens",
            "Pruebas de integración con pytest-asyncio",
            "Logging estructurado y métricas locales",
            "WebSockets + tareas en segundo plano",
            "Rate limiting y caché con Redis",
            "Docker Compose multi-stage",
            "Proyecto final documentado con OpenAPI",
        ],
        "streakDays": 14,
        "isActive": True,
    },
    {
        "id": "track-algorithms",
        "name": "Algoritmos",
        "completedSteps": 4,
        "totalSteps": 10,
        "currentMilestone": "Grafos BFS/DFS y caminos mínimos",
        "milestones": [
            "Arreglos y hash maps",
            "Dos punteros y ventana deslizante",
            "Pilas monótonas y colas",
            "Árboles binarios y recorridos",
            "Grafos BFS/DFS y caminos mínimos",
            "Heaps y colas de prioridad",
            "Búsqueda binaria sobre respuesta",
            "Programación dinámica 1D",
            "Programación dinámica 2D",
            "Simulacros cronometrados",
        ],
        "streakDays": 9,
        "isActive": False,
    },
]


class CareerManager:
    """Flexible SQLite-backed focus/study tracker with full CRUD and clean empty state."""

    def __init__(self, *, db: Database, event_bus: EventBus) -> None:
        self.db = db
        self.event_bus = event_bus

    async def initialize(self) -> None:
        # Seed only once on a brand-new DB so deleting all tracks stays empty permanently.
        seeded = await self.db.fetchone(
            "SELECT value_json FROM kv_state WHERE key = ?",
            (CAREER_SEEDED_KEY,),
        )
        existing = await self.db.fetchone("SELECT COUNT(*) AS total FROM career_tracks")
        if seeded is not None or (existing and int(existing["total"]) > 0):
            if seeded is None:
                await self.db.execute(
                    "INSERT OR IGNORE INTO kv_state (key, value_json) VALUES (?, ?)",
                    (CAREER_SEEDED_KEY, "true"),
                )
            return

        for track in DEFAULT_CAREER_TRACKS:
            await self.db.execute(
                """
                INSERT INTO career_tracks
                    (id, name, completed_steps, total_steps, current_milestone, milestones_json, streak_days, is_active)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    track["id"],
                    track["name"],
                    track["completedSteps"],
                    track["totalSteps"],
                    track["currentMilestone"],
                    json.dumps(track["milestones"]),
                    track["streakDays"],
                    1 if track["isActive"] else 0,
                ),
            )
        await self.db.execute(
            "INSERT OR REPLACE INTO kv_state (key, value_json) VALUES (?, ?)",
            (CAREER_SEEDED_KEY, "true"),
        )

    async def list_tracks(self) -> tuple[list[dict[str, Any]], str]:
        rows = await self.db.fetchall("SELECT * FROM career_tracks ORDER BY rowid ASC")
        tracks: list[dict[str, Any]] = []
        active_id = ""

        for row in rows:
            try:
                milestones = json.loads(str(row["milestones_json"]))
            except json.JSONDecodeError:
                milestones = [str(row["current_milestone"])]
            item = {
                "id": str(row["id"]),
                "name": str(row["name"]),
                "completedSteps": int(row["completed_steps"]),
                "totalSteps": int(row["total_steps"]),
                "currentMilestone": str(row["current_milestone"]),
                "milestones": milestones,
                "streakDays": int(row["streak_days"]),
            }
            tracks.append(item)
            if int(row["is_active"]) == 1:
                active_id = item["id"]

        if not active_id and tracks:
            active_id = tracks[0]["id"]
        return tracks, active_id

    async def select_track(self, track_id: str) -> str:
        row = await self.db.fetchone(
            "SELECT id FROM career_tracks WHERE id = ?", (track_id,)
        )
        if row is None:
            raise KeyError(f"Ruta no encontrada: {track_id}")

        await self.db.execute("UPDATE career_tracks SET is_active = 0")
        await self.db.execute(
            "UPDATE career_tracks SET is_active = 1 WHERE id = ?", (track_id,)
        )
        tracks, active_id = await self.list_tracks()
        await self.event_bus.publish(
            "career_updated",
            {"careerTracks": tracks, "activeCareerTrackId": active_id},
        )
        return active_id

    async def advance_step(self, track_id: str) -> list[dict[str, Any]]:
        row = await self.db.fetchone(
            "SELECT * FROM career_tracks WHERE id = ?", (track_id,)
        )
        if row is None:
            raise KeyError(f"Ruta no encontrada: {track_id}")

        completed = int(row["completed_steps"])
        total = int(row["total_steps"])
        streak = int(row["streak_days"])
        try:
            milestones = json.loads(str(row["milestones_json"]))
        except json.JSONDecodeError:
            milestones = [str(row["current_milestone"])]

        next_completed = min(total, completed + 1)
        next_streak = streak + 1 if next_completed > completed else streak
        if next_completed >= total:
            next_milestone = "Completada"
        elif milestones and next_completed < len(milestones):
            next_milestone = str(milestones[next_completed])
        else:
            next_milestone = str(row["current_milestone"])

        await self.db.execute(
            """
            UPDATE career_tracks
            SET completed_steps = ?, current_milestone = ?, streak_days = ?
            WHERE id = ?
            """,
            (next_completed, next_milestone, next_streak, track_id),
        )

        tracks, active_id = await self.list_tracks()
        await self.event_bus.publish(
            "career_updated",
            {"careerTracks": tracks, "activeCareerTrackId": active_id},
        )
        return tracks

    async def add_track(
        self,
        *,
        name: str,
        first_milestone: str,
        total_steps: int,
    ) -> dict[str, Any]:
        clean_name = name.strip()
        if len(clean_name) < 2:
            raise ValueError("El nombre debe tener al menos 2 caracteres.")
        clean_milestone = first_milestone.strip() or "Primer hito"
        clamped_steps = max(1, min(30, int(total_steps)))
        slug = re.sub(r"[^a-z0-9]+", "-", clean_name.lower()).strip("-") or "ruta"
        track_id = f"track-{slug}-{uuid.uuid4().hex[:4]}"

        await self.db.execute("UPDATE career_tracks SET is_active = 0")
        await self.db.execute(
            """
            INSERT INTO career_tracks
                (id, name, completed_steps, total_steps, current_milestone, milestones_json, streak_days, is_active)
            VALUES (?, ?, 0, ?, ?, ?, 1, 1)
            """,
            (
                track_id,
                clean_name,
                clamped_steps,
                clean_milestone,
                json.dumps([clean_milestone]),
            ),
        )

        tracks, active_id = await self.list_tracks()
        await self.event_bus.publish(
            "career_updated",
            {"careerTracks": tracks, "activeCareerTrackId": active_id},
        )
        return {"tracks": tracks, "activeId": active_id}

    async def update_track(
        self,
        track_id: str,
        *,
        name: Optional[str] = None,
        current_milestone: Optional[str] = None,
        total_steps: Optional[int] = None,
        completed_steps: Optional[int] = None,
    ) -> list[dict[str, Any]]:
        row = await self.db.fetchone(
            "SELECT * FROM career_tracks WHERE id = ?", (track_id,)
        )
        if row is None:
            raise KeyError(f"Ruta no encontrada: {track_id}")

        next_name = str(row["name"])
        if name is not None:
            clean = name.strip()
            if len(clean) < 2:
                raise ValueError("El nombre debe tener al menos 2 caracteres.")
            next_name = clean

        next_milestone = str(row["current_milestone"])
        if current_milestone is not None and current_milestone.strip():
            next_milestone = current_milestone.strip()

        next_total = int(row["total_steps"])
        if total_steps is not None:
            next_total = max(1, min(30, int(total_steps)))

        next_completed = int(row["completed_steps"])
        if completed_steps is not None:
            next_completed = max(0, min(next_total, int(completed_steps)))
        else:
            next_completed = min(next_completed, next_total)

        await self.db.execute(
            """
            UPDATE career_tracks
            SET name = ?, current_milestone = ?, total_steps = ?, completed_steps = ?
            WHERE id = ?
            """,
            (next_name, next_milestone, next_total, next_completed, track_id),
        )

        tracks, active_id = await self.list_tracks()
        await self.event_bus.publish(
            "career_updated",
            {"careerTracks": tracks, "activeCareerTrackId": active_id},
        )
        return tracks

    async def delete_track(self, track_id: str) -> dict[str, Any]:
        row = await self.db.fetchone(
            "SELECT id, is_active FROM career_tracks WHERE id = ?", (track_id,)
        )
        if row is None:
            raise KeyError(f"Ruta no encontrada: {track_id}")

        was_active = int(row["is_active"]) == 1
        await self.db.execute("DELETE FROM career_tracks WHERE id = ?", (track_id,))

        tracks, active_id = await self.list_tracks()
        if was_active and tracks:
            active_id = tracks[0]["id"]
            await self.db.execute(
                "UPDATE career_tracks SET is_active = 1 WHERE id = ?",
                (active_id,),
            )

        await self.event_bus.publish(
            "career_updated",
            {"careerTracks": tracks, "activeCareerTrackId": active_id},
        )
        return {"tracks": tracks, "activeId": active_id}
