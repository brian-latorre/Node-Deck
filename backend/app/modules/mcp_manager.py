from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Callable

from app.config import Settings
from app.core.event_bus import EventBus


DEFAULT_MCP_PROFILES: list[dict[str, Any]] = [
    {
        "id": "web-dev",
        "label": "Web Dev",
        "serverIds": [
            "github",
            "filesystem",
            "postgres",
            "playwright",
            "nodedeck-local",
        ],
    },
    {
        "id": "minecraft",
        "label": "Minecraft",
        "serverIds": ["filesystem", "nodedeck-local"],
    },
    {
        "id": "study-research",
        "label": "Estudio",
        "serverIds": ["filesystem", "github", "nodedeck-local"],
    },
]

DEFAULT_MCP_SERVERS: list[dict[str, Any]] = [
    {
        "id": "github",
        "name": "github",
        "transport": "stdio",
        "enabled": True,
        "estimatedContextTokens": 4200,
        "toolsCount": 18,
        "profiles": ["web-dev", "study-research"],
    },
    {
        "id": "filesystem",
        "name": "filesystem",
        "transport": "stdio",
        "enabled": True,
        "estimatedContextTokens": 1650,
        "toolsCount": 9,
        "profiles": ["web-dev", "minecraft", "study-research"],
    },
    {
        "id": "postgres",
        "name": "postgres",
        "transport": "stdio",
        "enabled": True,
        "estimatedContextTokens": 2100,
        "toolsCount": 7,
        "profiles": ["web-dev"],
    },
    {
        "id": "playwright",
        "name": "playwright",
        "transport": "stdio",
        "enabled": False,
        "estimatedContextTokens": 5400,
        "toolsCount": 22,
        "profiles": ["web-dev"],
    },
    {
        "id": "nodedeck-local",
        "name": "nodedeck-local",
        "transport": "sse",
        "enabled": True,
        "estimatedContextTokens": 980,
        "toolsCount": 6,
        "profiles": ["web-dev", "minecraft", "study-research"],
    },
]


class McpManager:
    """Manages local MCP server switches, profiles, token budgets, and safe client restart."""

    def __init__(
        self,
        *,
        settings: Settings,
        event_bus: EventBus,
        active_agents_provider: Callable[[], int],
    ) -> None:
        self.settings = settings
        self.event_bus = event_bus
        self._active_agents_provider = active_agents_provider
        self._profiles: list[dict[str, Any]] = [
            dict(p, serverIds=list(p["serverIds"])) for p in DEFAULT_MCP_PROFILES
        ]
        self._servers: list[dict[str, Any]] = [
            dict(s, profiles=list(s["profiles"])) for s in DEFAULT_MCP_SERVERS
        ]

    def initialize(self) -> None:
        cfg_path: Path = self.settings.mcp_config_path
        if cfg_path.exists() and cfg_path.is_file():
            try:
                raw = json.loads(cfg_path.read_text(encoding="utf-8"))
                enabled_map = raw.get("enabledServers") if isinstance(raw, dict) else None
                if isinstance(enabled_map, dict):
                    for srv in self._servers:
                        if srv["id"] in enabled_map:
                            srv["enabled"] = bool(enabled_map[srv["id"]])
            except (OSError, json.JSONDecodeError):
                pass
        else:
            self._persist_config()

    def _persist_config(self) -> None:
        cfg_path: Path = self.settings.mcp_config_path
        try:
            cfg_path.parent.mkdir(parents=True, exist_ok=True)
            payload = {
                "enabledServers": {srv["id"]: srv["enabled"] for srv in self._servers},
                "totalEstimatedContextTokens": self.total_estimated_tokens(),
            }
            cfg_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        except OSError:
            pass

    def list_servers(self) -> list[dict[str, Any]]:
        return [dict(s) for s in self._servers]

    def list_profiles(self) -> list[dict[str, Any]]:
        return [dict(p) for p in self._profiles]

    def total_estimated_tokens(self) -> int:
        return sum(
            int(srv["estimatedContextTokens"])
            for srv in self._servers
            if srv["enabled"]
        )

    def get_status(self) -> dict[str, Any]:
        active_agents = int(self._active_agents_provider())
        return {
            "servers": self.list_servers(),
            "profiles": self.list_profiles(),
            "totalEstimatedContextTokens": self.total_estimated_tokens(),
            "activeAgentsCount": active_agents,
            "restartLocked": active_agents > 0,
        }

    async def toggle_server(self, server_id: str) -> list[dict[str, Any]]:
        matched = False
        for srv in self._servers:
            if srv["id"] == server_id:
                srv["enabled"] = not srv["enabled"]
                matched = True
                break
        if not matched:
            raise KeyError(f"Servidor MCP no encontrado: {server_id}")

        self._persist_config()
        servers = self.list_servers()
        await self.event_bus.publish("mcp_updated", {"mcpServers": servers})
        return servers

    async def apply_profile(self, profile_id: str) -> list[dict[str, Any]]:
        profile = next((p for p in self._profiles if p["id"] == profile_id), None)
        if profile is None:
            raise KeyError(f"Perfil MCP no encontrado: {profile_id}")

        enabled_set = set(profile["serverIds"])
        for srv in self._servers:
            srv["enabled"] = srv["id"] in enabled_set

        self._persist_config()
        servers = self.list_servers()
        await self.event_bus.publish("mcp_updated", {"mcpServers": servers})
        return servers

    async def safe_restart_client(self) -> dict[str, Any]:
        active_agents = int(self._active_agents_provider())
        if active_agents > 0:
            label = "agente activo" if active_agents == 1 else "agentes activos"
            return {
                "ok": False,
                "message": f"Bloqueado: {active_agents} {label}. Detén la sesión para reiniciar.",
            }

        enabled_count = sum(1 for s in self._servers if s["enabled"])
        self._persist_config()
        return {
            "ok": True,
            "message": f"Cliente reiniciado con {enabled_count} servidores MCP activos.",
        }
