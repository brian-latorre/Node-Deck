from __future__ import annotations

import os
import subprocess
from typing import Any

from app.config import Settings
from app.core.database import Database
from app.core.event_bus import EventBus


class ShutdownGuard:
    """Idle shutdown guard state machine (dry-run safe by default)."""

    def __init__(
        self,
        *,
        settings: Settings,
        db: Database,
        event_bus: EventBus,
    ) -> None:
        self.settings = settings
        self.db = db
        self.event_bus = event_bus
        self._armed = False
        self._timeout_seconds = settings.idle_guard_timeout_seconds

    async def initialize(self) -> None:
        saved = await self.db.get_kv("idle_guard", default=None)
        if isinstance(saved, dict):
            self._armed = bool(saved.get("armed", False))
            self._timeout_seconds = int(
                saved.get("timeoutSeconds", self.settings.idle_guard_timeout_seconds)
            )

    def get_state(self) -> dict[str, Any]:
        return {
            "armed": self._armed,
            "timeoutSeconds": self._timeout_seconds,
        }

    async def set_armed(self, armed: bool) -> dict[str, Any]:
        self._armed = bool(armed)
        state = self.get_state()
        await self.db.set_kv("idle_guard", state)
        await self.event_bus.publish("idle_guard_updated", {"idleGuard": state})
        return state

    async def toggle(self) -> dict[str, Any]:
        return await self.set_armed(not self._armed)

    def trigger_shutdown(self) -> dict[str, Any]:
        """Executes shutdown only when armed and dry_run is explicitly False on Windows."""
        if not self._armed:
            return {"executed": False, "reason": "Guardia inactiva."}
        if self.settings.shutdown_dry_run or os.name != "nt":
            return {
                "executed": False,
                "dryRun": True,
                "reason": f"Simulación segura: apagado tras {self._timeout_seconds}s.",
            }
        subprocess.run(
            ["shutdown", "/s", "/t", str(self._timeout_seconds)],
            check=False,
        )
        return {"executed": True, "dryRun": False}
