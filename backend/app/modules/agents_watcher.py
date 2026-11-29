from __future__ import annotations

from datetime import datetime
from typing import Any, Optional

import psutil


AGENT_PROCESS_MARKERS = ("claude", "codex", "aider", "opencode", "cursor-agent")


class AgentsWatcher:
    """Observes local AI agent process activity to report live activeAgentsCount."""

    def __init__(self) -> None:
        self._override_active_count: Optional[int] = None
        self._session_id = "local-watcher"

    def set_override_count(self, count: Optional[int]) -> None:
        """Optional override used by tests or manual lock simulation."""
        self._override_active_count = count

    def detect_active_agents_count(self) -> int:
        if self._override_active_count is not None:
            return max(0, int(self._override_active_count))

        count = 0
        try:
            for proc in psutil.process_iter(attrs=["name", "cmdline"]):
                name = (proc.info.get("name") or "").lower()
                cmdline = " ".join(proc.info.get("cmdline") or []).lower()
                if any(
                    marker in name or f"/{marker}" in cmdline or f"\\{marker}" in cmdline
                    for marker in AGENT_PROCESS_MARKERS
                ):
                    count += 1
        except (psutil.Error, OSError):
            return 0
        return count

    def get_state(self) -> dict[str, Any]:
        active_count = self.detect_active_agents_count()
        now_label = datetime.now().strftime("%H:%M:%S")
        is_running = active_count > 0

        return {
            "sessionId": self._session_id,
            "status": "running" if is_running else "idle",
            "model": "observador-local",
            "effortLevel": "Medio",
            "elapsedSeconds": 0,
            "filesTouched": 0,
            "activeAgentsCount": active_count,
            "routing": {
                "id": "route-local",
                "summary": (
                    f"{active_count} procesos de agente detectados localmente"
                    if is_running
                    else "Sin procesos de agente activos en este equipo"
                ),
                "strategy": "Observación pasiva de procesos locales (psutil)",
                "activeForks": active_count,
                "updatedAt": now_label,
            },
            "subagents": [
                {
                    "id": "sub-local-observer",
                    "name": "Process Observer",
                    "role": "Monitorea sesiones locales activas",
                    "model": "local",
                    "status": "running" if is_running else "idle",
                    "progress": 100 if is_running else 0,
                    "tokens": 0,
                    "currentTarget": "psutil.process_iter",
                }
            ],
            "advisorFeed": [
                {
                    "id": "adv-local-lock",
                    "severity": "warn" if is_running else "ok",
                    "title": (
                        "Reinicio de cliente retenido"
                        if is_running
                        else "Reinicio de cliente disponible"
                    ),
                    "detail": (
                        f"Hay {active_count} proceso de agente activo."
                        if is_running
                        else "Sin agentes activos. Puedes reiniciar el cliente MCP."
                    ),
                    "timestamp": now_label,
                }
            ],
            "timeline": [
                {
                    "id": "ev-local-1",
                    "timestamp": now_label,
                    "actor": "Observador",
                    "action": (
                        f"Detectados {active_count} procesos activos"
                        if is_running
                        else "Sistema local sin sesiones activas"
                    ),
                }
            ],
        }
