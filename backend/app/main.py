from __future__ import annotations

from contextlib import asynccontextmanager
from typing import Any, Optional

import uvicorn
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import build_api_router
from app.api.ws import build_ws_router
from app.config import Settings
from app.core.command_bus import CommandBus
from app.core.database import Database
from app.core.event_bus import EventBus
from app.core.permissions import PermissionGuard
from app.mcp_server.server import NodeDeckMcpToolkit, build_fastmcp_server
from app.modules.agents_watcher import AgentsWatcher
from app.modules.career import CareerManager
from app.modules.ideas import IdeasEngine
from app.modules.mcp_manager import McpManager
from app.modules.scanner import ProjectScanner
from app.modules.services import ServiceManager
from app.modules.shutdown_guard import ShutdownGuard
from app.modules.telemetry import TelemetryTracker


class NodeDeckRuntime:
    """Owns all Phase 2 backend services, database, CommandBus, and MCP layer."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.db = Database(settings.db_path)
        self.event_bus = EventBus()
        self.permissions = PermissionGuard(settings, self.event_bus)
        self.command_bus = CommandBus(
            db=self.db,
            permissions=self.permissions,
            event_bus=self.event_bus,
        )

        self.agents_watcher = AgentsWatcher()
        self.telemetry = TelemetryTracker(settings)
        self.services = ServiceManager(
            settings=settings,
            db=self.db,
            event_bus=self.event_bus,
        )
        self.scanner = ProjectScanner(
            settings=settings,
            service_manager=self.services,
        )
        self.ideas = IdeasEngine(
            settings=settings,
            db=self.db,
            event_bus=self.event_bus,
            slug_provider=self.scanner.get_discovered_slugs,
        )
        self.mcp_manager = McpManager(
            settings=settings,
            event_bus=self.event_bus,
            active_agents_provider=self.agents_watcher.detect_active_agents_count,
        )
        self.career = CareerManager(db=self.db, event_bus=self.event_bus)
        self.shutdown_guard = ShutdownGuard(
            settings=settings,
            db=self.db,
            event_bus=self.event_bus,
        )

        self._register_commands()
        self.mcp_server, self.mcp_toolkit = build_fastmcp_server(self.command_bus)

    def _register_commands(self) -> None:
        # ---- Level 0: Read-Only ----
        self.command_bus.register("get_snapshot", lambda _: self.build_snapshot())
        self.command_bus.register(
            "list_services",
            self._async_wrap(lambda _: self.services.list_services()),
        )
        self.command_bus.register(
            "get_service_logs",
            self._async_wrap(
                lambda p: self.services.get_service_logs(
                    str(p["service_id"]), int(p.get("lines", 30))
                )
            ),
        )
        self.command_bus.register(
            "list_projects",
            self._async_wrap(
                lambda p: self.scanner.list_projects(
                    env=p.get("env"), stack=p.get("stack")
                )
            ),
        )
        self.command_bus.register("rescan_projects", lambda _: self.scanner.scan())
        self.command_bus.register(
            "get_ideas",
            lambda p: self.ideas.get_ideas(
                tag=p.get("tag"),
                status=p.get("status"),
                limit=int(p.get("limit", 50)),
            ),
        )
        self.command_bus.register(
            "get_mcp_status",
            self._async_wrap(lambda _: self.mcp_manager.get_status()),
        )
        self.command_bus.register(
            "get_telemetry_summary",
            self._async_wrap(lambda _: self.telemetry.poll()),
        )
        self.command_bus.register("get_career_status", self._get_career_status)

        # ---- Level 1: Autonomous Reversible ----
        self.command_bus.register(
            "start_service",
            lambda p: self.services.start_service(str(p["service_id"])),
            undo_builder=lambda p, _: {
                "action": "stop_service",
                "params": {"service_id": p["service_id"]},
            },
        )
        self.command_bus.register(
            "stop_service",
            lambda p: self.services.stop_service(str(p["service_id"])),
            undo_builder=lambda p, _: {
                "action": "start_service",
                "params": {"service_id": p["service_id"]},
            },
        )
        self.command_bus.register(
            "restart_service",
            lambda p: self.services.restart_service(str(p["service_id"])),
        )
        self.command_bus.register(
            "register_script",
            lambda p: self.services.register_service(
                name=str(p["name"]),
                command=str(p["command"]),
                cwd=str(p["cwd"]),
                auto_start=bool(p.get("auto_start", False)),
                policy=p.get("policy", "on-demand"),
                idle_ttl_seconds=int(p.get("idle_ttl_seconds", 300)),
            ),
            undo_builder=lambda _, res: {
                "action": "delete_service",
                "params": {"service_id": res["id"]},
            },
        )
        self.command_bus.register(
            "capture_idea",
            lambda p: self.ideas.capture_idea(
                text=str(p["text"]),
                source=str(p.get("source", "text")),
            ),
            undo_builder=lambda _, res: {
                "action": "delete_idea",
                "params": {"idea_id": res["id"]},
            },
        )
        self.command_bus.register(
            "delete_idea",
            lambda p: self.ideas.delete_idea(str(p["idea_id"])),
        )
        self.command_bus.register(
            "batch_triage_inbox",
            lambda _: self.ideas.batch_triage_inbox(),
        )
        self.command_bus.register(
            "select_career_track",
            lambda p: self.career.select_track(str(p["track_id"])),
        )
        self.command_bus.register(
            "complete_career_step",
            lambda p: self.career.advance_step(str(p["track_id"])),
        )
        self.command_bus.register(
            "add_career_track",
            lambda p: self.career.add_track(
                name=str(p["name"]),
                first_milestone=str(p.get("first_milestone", "")),
                total_steps=int(p.get("total_steps", 8)),
            ),
        )
        self.command_bus.register(
            "run_project_action",
            self._async_wrap(
                lambda p: self.scanner.run_safe_action(
                    str(p["project_id"]), str(p["action"])
                )
            ),
        )

        # ---- Level 2: Explicit Approval when actor == "agent" ----
        self.command_bus.register(
            "restart_ai_client",
            lambda _: self.mcp_manager.safe_restart_client(),
        )
        self.command_bus.register(
            "update_mcp_config",
            self._handle_update_mcp_config,
        )
        self.command_bus.register(
            "delete_service",
            lambda p: self.services.delete_service(str(p["service_id"])),
        )
        self.command_bus.register(
            "arm_shutdown_guard",
            self._handle_shutdown_guard,
        )

    @staticmethod
    def _async_wrap(fn: Any) -> Any:
        async def _inner(params: dict[str, Any]) -> Any:
            return fn(params)

        return _inner

    async def _get_career_status(self, _: dict[str, Any]) -> dict[str, Any]:
        tracks, active_id = await self.career.list_tracks()
        return {"tracks": tracks, "activeTrackId": active_id}

    async def _handle_update_mcp_config(
        self, params: dict[str, Any]
    ) -> list[dict[str, Any]]:
        mode = params.get("mode")
        if mode == "toggle_server":
            return await self.mcp_manager.toggle_server(str(params["server_id"]))
        if mode == "apply_profile":
            return await self.mcp_manager.apply_profile(str(params["profile_id"]))
        raise ValueError(f"Modo de actualización MCP inválido: {mode}")

    async def _handle_shutdown_guard(
        self, params: dict[str, Any]
    ) -> dict[str, Any]:
        if params.get("toggle"):
            return await self.shutdown_guard.toggle()
        return await self.shutdown_guard.set_armed(bool(params.get("armed", True)))

    async def build_snapshot(self) -> dict[str, Any]:
        tracks, active_track_id = await self.career.list_tracks()
        ideas = await self.ideas.get_ideas(limit=100)
        return {
            "telemetry": self.telemetry.poll(),
            "services": self.services.list_services(),
            "mcpServers": self.mcp_manager.list_servers(),
            "mcpProfiles": self.mcp_manager.list_profiles(),
            "projects": self.scanner.list_projects(),
            "agents": self.agents_watcher.get_state(),
            "ideas": ideas,
            "careerTracks": tracks,
            "activeCareerTrackId": active_track_id,
            "idleGuard": self.shutdown_guard.get_state(),
            "pendingApprovals": self.permissions.list_pending(),
        }

    async def startup(self, *, start_watchers: bool = True) -> None:
        await self.db.connect()
        await self.career.initialize()
        await self.shutdown_guard.initialize()
        await self.services.initialize()
        self.mcp_manager.initialize()
        await self.scanner.scan()
        if start_watchers:
            self.services.start_manifest_watcher()

    async def shutdown(self) -> None:
        await self.services.shutdown()
        await self.db.close()


def create_app(
    settings: Optional[Settings] = None,
    *,
    start_watchers: bool = True,
) -> FastAPI:
    cfg = settings or Settings()
    runtime = NodeDeckRuntime(cfg)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        await runtime.startup(start_watchers=start_watchers)
        try:
            yield
        finally:
            await runtime.shutdown()

    app = FastAPI(
        title="NodeDeck Local Backend",
        version=cfg.version,
        lifespan=lifespan,
    )
    app.state.runtime = runtime

    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["*"],
    )

    app.include_router(build_api_router())
    app.include_router(build_ws_router())

    # Mount FastMCP SSE app at /mcp when available in installed mcp version.
    sse_factory = getattr(runtime.mcp_server, "sse_app", None)
    if callable(sse_factory):
        app.mount("/mcp", sse_factory())

    return app


app = create_app()


if __name__ == "__main__":
    cfg = Settings()
    # Strictly bind to loopback 127.0.0.1 (never 0.0.0.0).
    uvicorn.run(
        "app.main:app",
        host="127.0.0.1",
        port=cfg.port,
        reload=False,
    )
