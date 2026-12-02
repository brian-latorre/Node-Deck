from __future__ import annotations

import asyncio
from typing import Any, Literal, Optional

from mcp.server.fastmcp import FastMCP

from app.core.command_bus import CommandBus
from app.core.permissions import ApprovalDeniedError


class NodeDeckMcpToolkit:
    """Compact, token-efficient MCP tool handlers delegating strictly to CommandBus."""

    def __init__(self, command_bus: CommandBus) -> None:
        self.bus = command_bus

    # ---- Level 0: Read-Only ----
    async def list_services(self) -> list[dict[str, Any]]:
        services = await self.bus.execute("list_services", {}, actor="agent")
        return [
            {
                "id": s["id"],
                "name": s["name"],
                "status": s["status"],
                "policy": s.get("policy", "on-demand"),
                "pid": s["pid"],
                "cpu": s["cpuPercent"],
                "ramMb": s["ramMb"],
            }
            for s in services
        ]

    async def get_service_logs(
        self, service_id: str, lines: int = 30
    ) -> dict[str, Any]:
        capped = max(1, min(80, int(lines)))
        return await self.bus.execute(
            "get_service_logs",
            {"service_id": service_id, "lines": capped},
            actor="agent",
        )

    async def list_projects(
        self,
        env: Optional[str] = None,
        stack: Optional[str] = None,
    ) -> list[dict[str, Any]]:
        projects = await self.bus.execute(
            "list_projects",
            {"env": env, "stack": stack},
            actor="agent",
        )
        return [
            {
                "id": p["id"],
                "name": p["name"],
                "env": p["environment"],
                "stack": p["stack"],
                "branch": p["gitBranch"],
                "dirty": p["dirtyFiles"],
                "port": p["activePort"],
            }
            for p in projects
        ]

    async def get_ideas(
        self,
        tag: Optional[str] = None,
        status: Optional[str] = "inbox",
        limit: int = 20,
    ) -> list[dict[str, Any]]:
        capped = max(1, min(50, int(limit)))
        ideas = await self.bus.execute(
            "get_ideas",
            {"tag": tag, "status": status, "limit": capped},
            actor="agent",
        )
        return [
            {
                "id": n["id"],
                "content": n["cleanText"],
                "tags": n["tags"],
                "status": n.get("status", "inbox"),
                "file": n["targetFile"],
                "createdAt": n["createdAt"],
            }
            for n in ideas
        ]

    async def get_mcp_status(self) -> dict[str, Any]:
        status = await self.bus.execute("get_mcp_status", {}, actor="agent")
        return {
            "enabled": [s["id"] for s in status["servers"] if s["enabled"]],
            "disabled": [s["id"] for s in status["servers"] if not s["enabled"]],
            "estTokens": status["totalEstimatedContextTokens"],
            "activeAgents": status["activeAgentsCount"],
            "restartLocked": status["restartLocked"],
        }

    async def get_telemetry_summary(self) -> dict[str, Any]:
        data = await self.bus.execute("get_telemetry_summary", {}, actor="agent")
        return {
            "todayTokens": data["todayTokens"],
            "target": data["dailySoftTarget"],
            "sessions": data["activeSessionsToday"],
            "topModel": data["topModel"],
            "activeTools": data["activeToolsCount"],
        }

    async def get_career_status(self) -> dict[str, Any]:
        data = await self.bus.execute("get_career_status", {}, actor="agent")
        active = next(
            (t for t in data["tracks"] if t["id"] == data["activeTrackId"]),
            data["tracks"][0] if data["tracks"] else None,
        )
        if active is None:
            return {"activeTrack": None, "totalTracks": 0}
        return {
            "id": active["id"],
            "name": active["name"],
            "progress": f"{active['completedSteps']}/{active['totalSteps']}",
            "milestone": active["currentMilestone"],
            "streakDays": active["streakDays"],
        }

    async def scan_storage(self) -> dict[str, Any]:
        data = await self.bus.execute("scan_storage", {}, actor="agent")
        disk = data.get("disk") or {}
        jellyfin = data.get("jellyfin") or {}
        return {
            "freeGb": disk.get("freeGb", 0.0),
            "reclaimableMbByCategory": data.get("reclaimableMbByCategory", {}),
            "jellyfinActiveStreams": int(jellyfin.get("activeStreams", 0)),
        }

    async def get_local_config(self) -> dict[str, Any]:
        """Returns the path and status of Git-ignored nodedeck.local.json for conflict-free local customization."""
        data = await self.bus.execute("get_local_config", {}, actor="agent")
        return {
            "exists": bool(data.get("exists", False)),
            "path": data.get("path", ""),
            "examplePath": data.get("examplePath", ""),
            "modifiedAt": data.get("modifiedAt"),
            "summary": data.get("summary", {}),
        }

    async def reload_local_config(self) -> dict[str, Any]:
        """Reloads nodedeck.local.json and rescans local projects, MCPs, and services without restarting NodeDeck."""
        data = await self.bus.execute("reload_local_config", {}, actor="agent")
        return {
            "ok": True,
            "path": data.get("path", ""),
            "projectsCount": int(data.get("projectsCount", 0)),
            "mcpServersCount": int(data.get("mcpServersCount", 0)),
            "summary": data.get("summary", {}),
        }

    # ---- Level 1: Autonomous Reversible ----
    async def start_service(self, service_id: str) -> dict[str, Any]:
        svc = await self.bus.execute(
            "start_service", {"service_id": service_id}, actor="agent"
        )
        return {"id": svc["id"], "status": svc["status"], "pid": svc["pid"]}

    async def stop_service(self, service_id: str) -> dict[str, Any]:
        svc = await self.bus.execute(
            "stop_service", {"service_id": service_id}, actor="agent"
        )
        return {"id": svc["id"], "status": svc["status"]}

    async def restart_service(self, service_id: str) -> dict[str, Any]:
        svc = await self.bus.execute(
            "restart_service", {"service_id": service_id}, actor="agent"
        )
        return {"id": svc["id"], "status": svc["status"], "pid": svc["pid"]}

    async def register_script_draft(
        self,
        name: str,
        command: str,
        cwd: str,
        policy: Literal["ephemeral", "on-demand", "persistent"] = "on-demand",
        auto_start: bool = False,
    ) -> dict[str, Any]:
        try:
            svc = await self.bus.execute(
                "register_script",
                {
                    "name": name,
                    "command": command,
                    "cwd": cwd,
                    "policy": policy,
                    "auto_start": auto_start,
                },
                actor="agent",
            )
            return {"ok": True, "id": svc["id"], "status": svc["status"]}
        except ApprovalDeniedError as exc:
            return {"ok": False, "denied": True, "reason": exc.reason}

    async def capture_idea(
        self, text: str, source: Literal["text", "voice"] = "text"
    ) -> dict[str, Any]:
        note = await self.bus.execute(
            "capture_idea",
            {"text": text, "source": source},
            actor="agent",
        )
        return {
            "id": note["id"],
            "tags": note["tags"],
            "file": note["targetFile"],
            "status": note.get("status", "inbox"),
        }

    async def complete_career_step(self, track_id: str) -> dict[str, Any]:
        tracks = await self.bus.execute(
            "complete_career_step",
            {"track_id": track_id},
            actor="agent",
        )
        updated = next((t for t in tracks if t["id"] == track_id), None)
        if updated is None:
            return {"ok": False}
        return {
            "ok": True,
            "id": updated["id"],
            "progress": f"{updated['completedSteps']}/{updated['totalSteps']}",
            "milestone": updated["currentMilestone"],
        }

    async def clean_safe_caches(
        self,
        categories: Optional[list[str]] = None,
    ) -> dict[str, Any]:
        requested = categories if categories is not None else ["media_caches", "safe_temps"]
        safe_only = [c for c in requested if c in ("media_caches", "safe_temps")]
        if any(c == "dev_artifacts" for c in requested):
            return {
                "ok": False,
                "denied": True,
                "reason": "dev_artifacts requiere aprobación explícita Nivel 2 desde la interfaz.",
            }
        if not safe_only:
            safe_only = ["media_caches", "safe_temps"]
        res = await self.bus.execute(
            "clean_storage",
            {
                "categories": safe_only,
                "confirm_dev_artifacts": False,
                "include_jellyfin": True,
            },
            actor="agent",
        )
        return {
            "ok": bool(res.get("ok", True)),
            "freedMb": res.get("freedMb", 0.0),
            "deletedCount": int(res.get("deletedCount", 0)),
            "skippedCount": int(res.get("skippedCount", 0)),
        }

    # ---- Level 2: Guarded (Requires UI Approval) ----
    async def request_mcp_profile_switch(self, profile_id: str) -> dict[str, Any]:
        try:
            servers = await self.bus.execute(
                "update_mcp_config",
                {"mode": "apply_profile", "profile_id": profile_id},
                actor="agent",
            )
            return {
                "ok": True,
                "profile": profile_id,
                "enabled": [s["id"] for s in servers if s["enabled"]],
            }
        except ApprovalDeniedError as exc:
            return {"ok": False, "denied": True, "reason": exc.reason}

    async def request_client_restart(self) -> dict[str, Any]:
        try:
            return await self.bus.execute("restart_ai_client", {}, actor="agent")
        except ApprovalDeniedError as exc:
            return {"ok": False, "denied": True, "reason": exc.reason}


def build_fastmcp_server(command_bus: CommandBus) -> tuple[FastMCP, NodeDeckMcpToolkit]:
    mcp = FastMCP(name="nodedeck-local")
    toolkit = NodeDeckMcpToolkit(command_bus)

    # Register compact tools on FastMCP instance
    mcp.tool()(toolkit.list_services)
    mcp.tool()(toolkit.get_service_logs)
    mcp.tool()(toolkit.list_projects)
    mcp.tool()(toolkit.get_ideas)
    mcp.tool()(toolkit.get_mcp_status)
    mcp.tool()(toolkit.get_telemetry_summary)
    mcp.tool()(toolkit.get_career_status)
    mcp.tool()(toolkit.scan_storage)
    mcp.tool()(toolkit.get_local_config)
    mcp.tool()(toolkit.reload_local_config)
    mcp.tool()(toolkit.start_service)
    mcp.tool()(toolkit.stop_service)
    mcp.tool()(toolkit.restart_service)
    mcp.tool()(toolkit.register_script_draft)
    mcp.tool()(toolkit.capture_idea)
    mcp.tool()(toolkit.complete_career_step)
    mcp.tool()(toolkit.clean_safe_caches)
    mcp.tool()(toolkit.request_mcp_profile_switch)
    mcp.tool()(toolkit.request_client_restart)

    return mcp, toolkit


def run_stdio_server() -> None:
    """Standalone stdio MCP entrypoint for desktop AI clients (e.g., Claude Desktop)."""
    from app.config import Settings
    from app.main import NodeDeckRuntime

    async def _boot() -> None:
        runtime = NodeDeckRuntime(Settings())
        await runtime.startup()
        try:
            await runtime.mcp_server.run_stdio_async()
        finally:
            await runtime.shutdown()

    asyncio.run(_boot())


if __name__ == "__main__":
    run_stdio_server()
