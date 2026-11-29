from __future__ import annotations

import json
import re
import uuid
from typing import Any

from app.core.database import Database
from app.core.event_bus import EventBus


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
        "name": "Algoritmos y Entrevistas",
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
            "Simulacros cronometrados de 45 min",
        ],
        "streakDays": 9,
        "isActive": False,
    },
    {
        "id": "track-sysdesign",
        "name": "Diseño de Sistemas",
        "completedSteps": 3,
        "totalSteps": 8,
        "currentMilestone": "Colas de mensajes y procesamiento asíncrono",
        "milestones": [
            "Balanceo de carga y reverse proxy",
            "Caché distribuida e invalidación",
            "Índices SQL y particionamiento",
            "Colas de mensajes y procesamiento asíncrono",
            "WebSockets vs SSE a escala",
            "Observabilidad y trazas",
            "Consistencia eventual",
            "Caso práctico de entrevista",
        ],
        "streakDays": 5,
        "isActive": False,
    },
    {
        "id": "track-react-ts",
        "name": "React & TS",
        "completedSteps": 7,
        "totalSteps": 10,
        "currentMilestone": "Arquitectura de adaptadores y pruebas unitarias",
        "milestones": [
            "Tipos genéricos y uniones discriminadas",
            "Hooks personalizados y estado derivado",
            "Patrones de composición sin prop drilling",
            "Accesibilidad y teclado en modales",
            "Optimización de renderizado",
            "Animaciones con física spring",
            "Arquitectura de adaptadores y pruebas unitarias",
            "Manejo de WebSockets resiliente",
            "Visualización SVG personalizada",
            "Build de producción con Vite",
        ],
        "streakDays": 11,
        "isActive": False,
    },
]


class CareerManager:
    """Persists Career & Tech Radar tracks, milestones, and streaks in SQLite."""

    def __init__(self, *, db: Database, event_bus: EventBus) -> None:
        self.db = db
        self.event_bus = event_bus

    async def initialize(self) -> None:
        existing = await self.db.fetchone("SELECT COUNT(*) AS total FROM career_tracks")
        if existing and int(existing["total"]) > 0:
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
            raise KeyError(f"Ruta de estudio no encontrada: {track_id}")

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
            raise KeyError(f"Ruta de estudio no encontrada: {track_id}")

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
            next_milestone = "Ruta completada"
        elif milestones:
            idx = min(len(milestones) - 1, next_completed)
            next_milestone = str(milestones[idx])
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
            raise ValueError("El nombre de la ruta debe tener al menos 2 caracteres.")
        clean_milestone = first_milestone.strip() or "Primer hito definido"
        clamped_steps = max(3, min(20, int(total_steps)))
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
