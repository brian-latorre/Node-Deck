from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import logging
import os
from pathlib import Path
import shutil
import subprocess
from typing import Any, Callable, Optional

import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.api.routes import build_api_router
from app.api.ws import build_ws_router
from app.config import Settings
from app.core.command_bus import CommandBus
from app.core.database import Database
from app.core.event_bus import EventBus
from app.core.logging_config import configure_logging
from app.core.module_registry import FunctionModuleAdapter, ModuleRegistry
from app.core.permissions import PermissionGuard
from app.desktop.windows_integration import (
    get_desktop_integration_status,
    install_desktop_shortcuts,
    set_windows_startup,
)
from app.mcp_server.server import build_fastmcp_server
from app.modules.agents_watcher import AgentsWatcher
from app.modules.career import CareerManager
from app.modules.ideas import IdeasEngine
from app.modules.mcp_manager import McpManager
from app.modules.scanner import ProjectScanner
from app.modules.services import ServiceManager
from app.modules.settings import RuntimeSettingsManager
from app.modules.shutdown_guard import ShutdownGuard
from app.modules.storage_guard import StorageGuardModule
from app.modules.telemetry import TelemetryTracker

logger = logging.getLogger("nodedeck.main")


class NodeDeckRuntime:
    """Owns all backend services, SQLite database, runtime settings, CommandBus, and MCP layer."""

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

        self.runtime_settings = RuntimeSettingsManager(
            settings=settings,
            db=self.db,
            event_bus=self.event_bus,
        )
        self.agents_watcher = AgentsWatcher(settings=settings)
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
            db=self.db,
        )
        self.career = CareerManager(db=self.db, event_bus=self.event_bus)
        self.shutdown_guard = ShutdownGuard(
            settings=settings,
            db=self.db,
            event_bus=self.event_bus,
        )
        self.storage_guard = StorageGuardModule(
            settings=settings,
            db=self.db,
            event_bus=self.event_bus,
            runtime_settings_provider=self.runtime_settings.get_settings,
        )

        self._poll_task: Optional[asyncio.Task[None]] = None
        self._window_focus_callback: Optional[Callable[[], bool]] = None
        self.registry = ModuleRegistry()
        self._register_modules()
        self._register_commands()
        self.mcp_server, self.mcp_toolkit = build_fastmcp_server(self.command_bus)

    def _register_modules(self) -> None:
        """Registers domain modules in dependency order (settings first, services/scanner last)."""

        async def _career_snapshot() -> dict[str, Any]:
            tracks, active_track_id = await self.career.list_tracks()
            return {
                "careerTracks": tracks,
                "activeCareerTrackId": active_track_id,
            }

        async def _ideas_snapshot() -> dict[str, Any]:
            return {"ideas": await self.ideas.get_ideas(limit=100)}

        async def _agents_shutdown() -> None:
            self.agents_watcher.stop_file_watcher()

        # 1. RuntimeSettings MUST initialize first so persisted paths hydrate self.settings.
        self.registry.register(
            FunctionModuleAdapter(
                module_id="runtime_settings",
                on_startup=self.runtime_settings.initialize,
                snapshot_fn=lambda: {
                    "settings": self.runtime_settings.get_settings(),
                    "hideCareerBar": bool(
                        self.runtime_settings.get_settings().get("hideCareerBar", False)
                    ),
                },
            )
        )
        self.registry.register(
            FunctionModuleAdapter(
                module_id="career",
                on_startup=self.career.initialize,
                snapshot_fn=_career_snapshot,
            )
        )
        self.registry.register(
            FunctionModuleAdapter(
                module_id="shutdown_guard",
                on_startup=self.shutdown_guard.initialize,
                snapshot_fn=lambda: {"idleGuard": self.shutdown_guard.get_state()},
            )
        )
        self.registry.register(
            FunctionModuleAdapter(
                module_id="mcp_manager",
                on_startup=self.mcp_manager.initialize,
                snapshot_fn=lambda: {
                    "mcpServers": self.mcp_manager.list_servers(),
                    "mcpProfiles": self.mcp_manager.list_profiles(),
                },
            )
        )
        self.registry.register(
            FunctionModuleAdapter(
                module_id="ideas",
                snapshot_fn=_ideas_snapshot,
            )
        )
        self.registry.register(
            FunctionModuleAdapter(
                module_id="telemetry",
                snapshot_fn=lambda: {"telemetry": self.telemetry.poll()},
            )
        )
        self.registry.register(
            FunctionModuleAdapter(
                module_id="agents_watcher",
                on_shutdown=_agents_shutdown,
                snapshot_fn=lambda: {"agents": self.agents_watcher.get_state()},
            )
        )
        # Services & scanner registered last so reverse shutdown stops child processes first.
        self.registry.register(
            FunctionModuleAdapter(
                module_id="services",
                on_startup=self.services.initialize,
                on_shutdown=self.services.shutdown,
                snapshot_fn=lambda: {
                    "services": self.services.list_services(),
                    "detectedServices": self.services.discover_live_services(),
                },
            )
        )
        self.registry.register(
            FunctionModuleAdapter(
                module_id="scanner",
                on_startup=self.scanner.scan,
                snapshot_fn=lambda: {"projects": self.scanner.list_projects()},
            )
        )
        # Pluggable BaseModule implementation registered directly in ModuleRegistry
        self.registry.register(self.storage_guard)

    def set_window_focus_callback(
        self, callback: Optional[Callable[[], bool]]
    ) -> None:
        self._window_focus_callback = callback

    def focus_window(self) -> bool:
        if self._window_focus_callback is None:
            return False
        try:
            return bool(self._window_focus_callback())
        except Exception:
            logger.exception("Error al invocar focus_window en escritorio.")
            return False

    def _register_commands(self) -> None:
        # ---- Level 0: Read-Only ----
        self.command_bus.register("get_snapshot", lambda _: self.build_snapshot())
        self.command_bus.register(
            "get_settings",
            self._async_wrap(lambda _: self.runtime_settings.get_settings()),
        )
        self.command_bus.register(
            "validate_settings_paths",
            self._async_wrap(
                lambda p: self.runtime_settings.validate_paths(p.get("candidate"))
            ),
        )
        self.command_bus.register(
            "list_services",
            self._async_wrap(lambda _: self.services.list_services()),
        )
        self.command_bus.register(
            "list_detected_services",
            self._async_wrap(lambda _: self.services.discover_live_services()),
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
            "get_project_context",
            self._async_wrap(
                lambda p: self.scanner.export_project_context(str(p["project_id"]))
            ),
        )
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
        self.command_bus.register("rescan_mcp", self._handle_rescan_mcp)
        self.command_bus.register(
            "get_telemetry_summary",
            self._async_wrap(lambda _: self.telemetry.poll()),
        )
        self.command_bus.register("get_career_status", self._get_career_status)
        self.command_bus.register(
            "scan_storage",
            lambda p: self.storage_guard.scan(publish=bool(p.get("publish", False))),
        )
        self.command_bus.register(
            "get_local_config",
            self._async_wrap(lambda _: self.runtime_settings.get_local_config_info()),
        )
        self.command_bus.register(
            "get_desktop_integration",
            self._async_wrap(lambda _: get_desktop_integration_status()),
        )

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
            "update_career_track",
            lambda p: self.career.update_track(
                str(p["track_id"]),
                name=p.get("name"),
                current_milestone=p.get("current_milestone"),
                total_steps=p.get("total_steps"),
                completed_steps=p.get("completed_steps"),
            ),
        )
        self.command_bus.register(
            "delete_career_track",
            lambda p: self.career.delete_track(str(p["track_id"])),
        )
        self.command_bus.register(
            "create_mcp_profile",
            lambda p: self.mcp_manager.create_profile(
                label=str(p["label"]),
                description=str(p.get("description", "")),
                server_ids=list(p.get("server_ids", [])),
            ),
        )
        self.command_bus.register(
            "update_mcp_profile",
            lambda p: self.mcp_manager.update_profile(
                profile_id=str(p["profile_id"]),
                label=str(p["label"]),
                description=str(p.get("description", "")),
                server_ids=list(p.get("server_ids", [])),
            ),
        )
        self.command_bus.register(
            "delete_mcp_profile",
            lambda p: self.mcp_manager.delete_profile(str(p["profile_id"])),
        )
        self.command_bus.register(
            "run_project_action",
            self._async_wrap(
                lambda p: self.scanner.run_safe_action(
                    str(p["project_id"]), str(p["action"])
                )
            ),
        )
        self.command_bus.register(
            "create_git_checkpoint",
            self._async_wrap(
                lambda p: self.scanner.create_git_checkpoint(str(p["project_id"]))
            ),
        )
        self.command_bus.register(
            "set_agents_lock_override",
            self._handle_set_agents_lock_override,
        )
        self.command_bus.register(
            "clean_storage",
            lambda p: self.storage_guard.clean(
                categories=p.get("categories"),
                target_ids=p.get("target_ids"),
                confirm_dev_artifacts=bool(p.get("confirm_dev_artifacts", False)),
                include_jellyfin=bool(p.get("include_jellyfin", True)),
            ),
        )
        self.command_bus.register(
            "add_storage_target",
            lambda p: self.storage_guard.add_custom_target(
                label=str(p["label"]),
                path=str(p["path"]),
                tier=p.get("tier", "safe_temps"),
            ),
        )
        self.command_bus.register(
            "toggle_storage_target",
            lambda p: self.storage_guard.toggle_target(
                str(p["target_id"]),
                enabled=p.get("enabled"),
            ),
        )
        self.command_bus.register(
            "delete_storage_target",
            lambda p: self.storage_guard.delete_custom_target(str(p["target_id"])),
        )
        self.command_bus.register(
            "reload_local_config",
            self._handle_reload_local_config,
        )
        self.command_bus.register(
            "init_local_config",
            self._async_wrap(lambda _: self.runtime_settings.ensure_local_config_exists()),
        )
        self.command_bus.register(
            "set_windows_startup",
            self._async_wrap(lambda p: set_windows_startup(bool(p.get("enabled", False)))),
        )
        self.command_bus.register(
            "install_desktop_shortcuts",
            self._async_wrap(
                lambda p: install_desktop_shortcuts(include_startup=p.get("include_startup"))
            ),
        )

        # ---- Level 2: Explicit Approval when actor == "agent" ----
        self.command_bus.register(
            "update_settings",
            self._handle_update_settings,
        )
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
            "stop_detected_service",
            lambda p: self.services.stop_detected_process(int(p["pid"])),
        )
        self.command_bus.register(
            "trigger_self_update",
            self._handle_trigger_self_update,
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

    async def _handle_rescan_mcp(self, _: dict[str, Any]) -> dict[str, Any]:
        self.mcp_manager.rescan()
        status = self.mcp_manager.get_status()
        await self.event_bus.publish(
            "mcp_updated",
            {
                "mcpServers": status["servers"],
                "mcpProfiles": status["profiles"],
            },
        )
        return status

    async def _handle_reload_local_config(self, _: dict[str, Any]) -> dict[str, Any]:
        info = await self.runtime_settings.reload_local_overrides()
        await self.services.sync_local_extra_services()
        await self.services.auto_discover_external_services()
        projects = await self.scanner.scan()
        self.mcp_manager.rescan()
        self.agents_watcher.start_file_watcher()
        self.storage_guard.sync_from_runtime_settings(self.runtime_settings.get_settings())
        await self.event_bus.publish(
            "mcp_updated",
            {
                "mcpServers": self.mcp_manager.list_servers(),
                "mcpProfiles": self.mcp_manager.list_profiles(),
            },
        )
        return {
            **info,
            "projectsCount": len(projects),
            "mcpServersCount": len(self.mcp_manager.list_servers()),
        }

    async def _handle_update_settings(self, params: dict[str, Any]) -> dict[str, Any]:
        updated = await self.runtime_settings.update_settings(params)
        if any(
            k in params
            for k in ("mcpDirectory", "mcpSwitchScript", "mcpClientConfigPath")
        ):
            self.mcp_manager.rescan()
            await self.event_bus.publish(
                "mcp_updated",
                {
                    "mcpServers": self.mcp_manager.list_servers(),
                    "mcpProfiles": self.mcp_manager.list_profiles(),
                },
            )
        if "scanRoots" in params:
            await self.scanner.scan()
            self.agents_watcher.start_file_watcher()
        if "scriptsDir" in params:
            await self.services.auto_discover_external_services()
        if "transcriptPath" in params:
            await self.event_bus.publish(
                "telemetry_updated", {"telemetry": self.telemetry.poll()}
            )
        if any(
            k in params
            for k in (
                "jellyfinUrl",
                "jellyfinApiKey",
                "jellyfinEnabled",
                "lowDiskThresholdGb",
                "devInactiveDays",
                "scanRoots",
            )
        ):
            self.storage_guard.sync_from_runtime_settings(updated)
            await self.storage_guard.scan(publish=True)
        return updated

    async def _handle_set_agents_lock_override(
        self, params: dict[str, Any]
    ) -> dict[str, Any]:
        raw = params.get("override_count")
        override_val = None if raw is None else int(raw)
        self.agents_watcher.set_override_count(override_val)
        agents_state = self.agents_watcher.get_state()
        await self.event_bus.publish("agent_tick", {"agents": agents_state})
        return agents_state

    async def _handle_trigger_self_update(
        self, _: dict[str, Any]
    ) -> dict[str, Any]:
        repo_root = Path(__file__).resolve().parents[2]
        update_script = repo_root / "update.ps1"
        if not update_script.is_file():
            return {
                "ok": False,
                "message": "No se encontró update.ps1 en la raíz del repositorio.",
            }

        if os.name != "nt":
            return {
                "ok": False,
                "message": "Actualización automática disponible solo en Windows.",
            }

        pwsh = shutil.which("powershell.exe") or shutil.which("powershell") or "powershell.exe"
        detached_flags = (
            getattr(subprocess, "DETACHED_PROCESS", 0x00000008)
            | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)
        )
        try:
            subprocess.Popen(
                [
                    pwsh,
                    "-NoProfile",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-File",
                    str(update_script),
                ],
                cwd=str(repo_root),
                creationflags=detached_flags,
                close_fds=True,
            )
        except OSError as exc:
            return {"ok": False, "message": f"No se pudo lanzar update.ps1: {exc}"}

        return {
            "ok": True,
            "message": "Actualizando NodeDeck en segundo plano...",
        }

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
        snapshot = await self.registry.collect_snapshot()
        snapshot["pendingApprovals"] = self.permissions.list_pending()
        return snapshot

    async def _background_poll_loop(self) -> None:
        last_agents_signature: Optional[tuple[int, int, int]] = None
        last_today_tokens: Optional[int] = None
        last_detected_signature: Optional[tuple[tuple[str, int], ...]] = None
        storage_tick_counter = 0
        try:
            while True:
                await asyncio.sleep(5.0)
                storage_tick_counter += 1
                agents_state = self.agents_watcher.get_state()
                sig = (
                    int(agents_state.get("activeAgentsCount", 0)),
                    len(agents_state.get("subAgents", [])),
                    len(agents_state.get("recentFiles", [])),
                )
                if last_agents_signature is None or sig != last_agents_signature:
                    last_agents_signature = sig
                    await self.event_bus.publish(
                        "agent_tick", {"agents": agents_state}
                    )

                detected = self.services.discover_live_services()
                detected_sig = tuple((str(d["id"]), int(d["port"])) for d in detected)
                if last_detected_signature is None or detected_sig != last_detected_signature:
                    last_detected_signature = detected_sig
                    await self.event_bus.publish(
                        "service_updated",
                        {
                            "services": self.services.list_services(),
                            "detectedServices": detected,
                        },
                    )

                telemetry_state = self.telemetry.poll()
                current_tokens = int(telemetry_state.get("todayTokens", 0))
                if last_today_tokens is None or current_tokens != last_today_tokens:
                    last_today_tokens = current_tokens
                    await self.event_bus.publish(
                        "telemetry_updated", {"telemetry": telemetry_state}
                    )

                # Refresh disk space + Jellyfin status every ~60s (12 * 5s)
                if storage_tick_counter % 12 == 0:
                    try:
                        await self.storage_guard.scan(publish=True)
                    except Exception:
                        logger.debug("Periodic storage scan skipped.", exc_info=True)
        except asyncio.CancelledError:
            return

    async def startup(self, *, start_watchers: bool = True) -> None:
        logger.info("Iniciando NodeDeckRuntime v%s", self.settings.version)
        await self.db.connect()
        await self.registry.startup_all()
        if start_watchers:
            self.services.start_manifest_watcher()
            self.agents_watcher.start_file_watcher()
            self._poll_task = asyncio.create_task(self._background_poll_loop())

    async def shutdown(self) -> None:
        logger.info("Ejecutando cierre ordenado de NodeDeckRuntime...")
        await self.registry.shutdown_all(timeout_per_module=8.0)

        if self._poll_task is not None:
            self._poll_task.cancel()
            try:
                await asyncio.wait_for(self._poll_task, timeout=2.0)
            except (asyncio.CancelledError, asyncio.TimeoutError):
                pass
            self._poll_task = None

        await self.db.close()
        logger.info("NodeDeckRuntime detenido correctamente.")


def _mount_static_frontend(app: FastAPI, dist_dir: Path) -> bool:
    """Mounts compiled Vite dist/ assets and safe SPA fallback on same origin."""
    resolved_dist = dist_dir.resolve()
    index_file = resolved_dist / "index.html"
    if not resolved_dist.is_dir() or not index_file.is_file():
        return False

    assets_dir = resolved_dist / "assets"
    if assets_dir.is_dir():
        app.mount(
            "/assets",
            StaticFiles(directory=str(assets_dir)),
            name="nodedeck-assets",
        )

    @app.get("/", include_in_schema=False)
    async def serve_spa_root() -> FileResponse:
        return FileResponse(index_file)

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_spa_fallback(full_path: str) -> FileResponse:
        normalized = full_path.lstrip("/")
        if (
            normalized == "api"
            or normalized.startswith("api/")
            or normalized == "ws"
            or normalized.startswith("ws/")
            or normalized == "mcp"
            or normalized.startswith("mcp/")
        ):
            raise HTTPException(status_code=404, detail="Not found")

        if ".." in Path(normalized).parts:
            raise HTTPException(status_code=404, detail="Invalid path")

        candidate = (resolved_dist / normalized).resolve()
        try:
            is_inside = candidate.is_relative_to(resolved_dist)
        except ValueError:
            is_inside = False

        if not is_inside:
            raise HTTPException(status_code=404, detail="Invalid path")

        if candidate.is_file():
            return FileResponse(candidate)

        return FileResponse(index_file)

    logger.info("Sirviendo frontend compilado desde %s", resolved_dist)
    return True


def create_app(
    settings: Optional[Settings] = None,
    *,
    start_watchers: bool = True,
    dist_dir: Optional[Path] = None,
    enable_logging: bool = False,
) -> FastAPI:
    if enable_logging:
        configure_logging(console=True)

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

    sse_factory = getattr(runtime.mcp_server, "sse_app", None)
    if callable(sse_factory):
        app.mount("/mcp", sse_factory())

    target_dist = dist_dir if dist_dir is not None else cfg.resolve_dist_dir()
    app.state.serving_static_dist = _mount_static_frontend(app, target_dist)

    return app


app = create_app()


if __name__ == "__main__":
    configure_logging(console=True)
    cfg = Settings()
    uvicorn.run(
        "app.main:app",
        host="127.0.0.1",
        port=cfg.port,
        reload=False,
    )
