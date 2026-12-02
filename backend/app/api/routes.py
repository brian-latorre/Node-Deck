from __future__ import annotations

from typing import Any, Literal, Optional

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field

from app.core.permissions import ApprovalDeniedError


class RegisterScriptBody(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    command: str = Field(min_length=1, max_length=500)
    cwd: str = Field(min_length=1, max_length=500)
    autoStart: bool = False
    policy: Literal["ephemeral", "on-demand", "persistent"] = "on-demand"
    idleTtlSeconds: int = Field(default=300, ge=30, le=86400)


class ProjectActionBody(BaseModel):
    action: Literal["open-folder", "terminal", "ide", "run-dev"]


class AddIdeaBody(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    source: Literal["text", "voice"] = "text"


class SelectCareerBody(BaseModel):
    trackId: str = Field(min_length=1, max_length=120)


class AddCareerTrackBody(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    firstMilestone: str = Field(default="Primer hito", max_length=240)
    totalSteps: int = Field(default=8, ge=1, le=30)


class UpdateCareerTrackBody(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    currentMilestone: Optional[str] = Field(default=None, max_length=240)
    totalSteps: Optional[int] = Field(default=None, ge=1, le=30)
    completedSteps: Optional[int] = Field(default=None, ge=0, le=30)


class UpsertMcpProfileBody(BaseModel):
    label: str = Field(min_length=1, max_length=80)
    description: str = Field(default="", max_length=200)
    serverIds: list[str] = Field(default_factory=list)


class UpdateSettingsBody(BaseModel):
    mcpDirectory: Optional[str] = None
    mcpSwitchScript: Optional[str] = None
    mcpClientConfigPath: Optional[str] = None
    scriptsDir: Optional[str] = None
    transcriptPath: Optional[str] = None
    scanRoots: Optional[list[str]] = None
    obsidianDailyDir: Optional[str] = None
    hideCareerBar: Optional[bool] = None
    theme: Optional[str] = None
    jellyfinUrl: Optional[str] = None
    jellyfinApiKey: Optional[str] = None
    jellyfinEnabled: Optional[bool] = None
    lowDiskThresholdGb: Optional[int] = Field(default=None, ge=1, le=500)
    devInactiveDays: Optional[int] = Field(default=None, ge=1, le=365)


class StorageCleanBody(BaseModel):
    categories: Optional[list[Literal["media_caches", "safe_temps", "dev_artifacts"]]] = None
    targetIds: Optional[list[str]] = None
    confirmDevArtifacts: bool = False
    includeJellyfin: bool = True


class AddStorageTargetBody(BaseModel):
    label: str = Field(min_length=1, max_length=80)
    path: str = Field(min_length=2, max_length=500)
    tier: Literal["media_caches", "safe_temps", "dev_artifacts"] = "safe_temps"


class ToggleStorageTargetBody(BaseModel):
    enabled: Optional[bool] = None


class LockOverrideBody(BaseModel):
    overrideCount: Optional[int] = Field(default=None, ge=0, le=99)


class ResolveApprovalBody(BaseModel):
    approved: bool


class UndoActionBody(BaseModel):
    action: Literal["stop_service", "start_service", "delete_service", "delete_idea"]
    params: dict[str, Any] = Field(default_factory=dict)


class WindowsStartupBody(BaseModel):
    enabled: bool


class InstallShortcutsBody(BaseModel):
    includeStartup: Optional[bool] = None


def _runtime(request: Request) -> Any:
    return request.app.state.runtime


def build_api_router() -> APIRouter:
    router = APIRouter(prefix="/api", tags=["nodedeck"])

    @router.get("/health")
    async def health(request: Request) -> dict[str, Any]:
        rt = _runtime(request)
        return {
            "ok": True,
            "status": "ok",
            "version": rt.settings.version,
            "mode": "local",
        }

    @router.get("/snapshot")
    async def get_snapshot(request: Request) -> dict[str, Any]:
        rt = _runtime(request)
        return await rt.command_bus.execute("get_snapshot", {}, actor="ui")

    # ---- Runtime Settings & Path Validation ----
    @router.get("/settings")
    async def get_settings(request: Request) -> dict[str, Any]:
        rt = _runtime(request)
        return await rt.command_bus.execute("get_settings", {}, actor="ui")

    @router.put("/settings")
    async def update_settings(
        request: Request,
        body: UpdateSettingsBody,
    ) -> dict[str, Any]:
        rt = _runtime(request)
        patch = body.model_dump(exclude_none=True)
        try:
            return await rt.command_bus.execute("update_settings", patch, actor="ui")
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/settings/validate")
    async def validate_settings_paths(
        request: Request,
        body: Optional[UpdateSettingsBody] = None,
    ) -> list[dict[str, Any]]:
        rt = _runtime(request)
        candidate = body.model_dump(exclude_none=True) if body is not None else None
        return await rt.command_bus.execute(
            "validate_settings_paths",
            {"candidate": candidate},
            actor="ui",
        )

    # ---- Desktop Window Wake (Single-Instance Guard) ----
    @router.post("/window/focus")
    async def focus_desktop_window(request: Request) -> dict[str, Any]:
        rt = _runtime(request)
        focused = rt.focus_window()
        return {"ok": True, "focused": focused}

    # ---- System / Shutdown Guard & Self-Update ----
    @router.post("/system/idle-guard/toggle")
    async def toggle_idle_guard(request: Request) -> dict[str, Any]:
        rt = _runtime(request)
        return await rt.command_bus.execute("arm_shutdown_guard", {"toggle": True}, actor="ui")

    @router.post("/system/update")
    async def trigger_self_update(request: Request) -> dict[str, Any]:
        rt = _runtime(request)
        return await rt.command_bus.execute("trigger_self_update", {}, actor="ui")

    # ---- Conflict-Free Local Override Config (nodedeck.local.json) ----
    @router.get("/local-config")
    async def get_local_config(request: Request) -> dict[str, Any]:
        rt = _runtime(request)
        return await rt.command_bus.execute("get_local_config", {}, actor="ui")

    @router.post("/local-config/init")
    async def init_local_config(request: Request) -> dict[str, Any]:
        rt = _runtime(request)
        return await rt.command_bus.execute("init_local_config", {}, actor="ui")

    @router.post("/local-config/reload")
    async def reload_local_config(request: Request) -> dict[str, Any]:
        rt = _runtime(request)
        return await rt.command_bus.execute("reload_local_config", {}, actor="ui")

    # ---- Windows Desktop Shortcuts & Startup Integration ----
    @router.get("/system/desktop-integration")
    async def get_desktop_integration(request: Request) -> dict[str, Any]:
        rt = _runtime(request)
        return await rt.command_bus.execute("get_desktop_integration", {}, actor="ui")

    @router.post("/system/desktop-integration/startup")
    async def toggle_windows_startup(
        request: Request,
        body: WindowsStartupBody,
    ) -> dict[str, Any]:
        rt = _runtime(request)
        return await rt.command_bus.execute(
            "set_windows_startup",
            {"enabled": body.enabled},
            actor="ui",
        )

    @router.post("/system/desktop-integration/shortcuts")
    async def create_desktop_shortcuts(
        request: Request,
        body: Optional[InstallShortcutsBody] = None,
    ) -> dict[str, Any]:
        rt = _runtime(request)
        return await rt.command_bus.execute(
            "install_desktop_shortcuts",
            {"include_startup": body.includeStartup if body is not None else None},
            actor="ui",
        )

    # ---- Agents Lock Override ----
    @router.post("/agents/lock-override")
    async def set_agents_lock_override(
        request: Request,
        body: LockOverrideBody,
    ) -> dict[str, Any]:
        rt = _runtime(request)
        return await rt.command_bus.execute(
            "set_agents_lock_override",
            {"override_count": body.overrideCount},
            actor="ui",
        )

    # ---- Services ----
    @router.get("/services")
    async def list_services(request: Request) -> list[dict[str, Any]]:
        rt = _runtime(request)
        return await rt.command_bus.execute("list_services", {}, actor="ui")

    @router.get("/services/detected")
    async def list_detected_services(request: Request) -> list[dict[str, Any]]:
        rt = _runtime(request)
        return await rt.command_bus.execute("list_detected_services", {}, actor="ui")

    @router.post("/services/detected/{pid}/stop")
    async def stop_detected_service(request: Request, pid: int) -> dict[str, Any]:
        rt = _runtime(request)
        try:
            return await rt.command_bus.execute(
                "stop_detected_service",
                {"pid": pid},
                actor="ui",
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc

    @router.get("/services/{service_id}/logs")
    async def get_service_logs(
        request: Request,
        service_id: str,
        lines: int = Query(default=30, ge=1, le=80),
    ) -> dict[str, Any]:
        rt = _runtime(request)
        try:
            return await rt.command_bus.execute(
                "get_service_logs",
                {"service_id": service_id, "lines": lines},
                actor="ui",
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @router.post("/services")
    async def register_script(
        request: Request,
        body: RegisterScriptBody,
    ) -> dict[str, Any]:
        rt = _runtime(request)
        try:
            return await rt.command_bus.execute(
                "register_script",
                {
                    "name": body.name,
                    "command": body.command,
                    "cwd": body.cwd,
                    "auto_start": body.autoStart,
                    "policy": body.policy,
                    "idle_ttl_seconds": body.idleTtlSeconds,
                },
                actor="ui",
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/services/{service_id}/{action}")
    async def control_service(
        request: Request,
        service_id: str,
        action: Literal["start", "stop", "restart"],
    ) -> dict[str, Any]:
        rt = _runtime(request)
        cmd_action = f"{action}_service"
        try:
            return await rt.command_bus.execute(
                cmd_action,
                {"service_id": service_id},
                actor="ui",
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @router.delete("/services/{service_id}")
    async def delete_service(request: Request, service_id: str) -> dict[str, Any]:
        rt = _runtime(request)
        try:
            return await rt.command_bus.execute(
                "delete_service",
                {"service_id": service_id},
                actor="ui",
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ApprovalDeniedError as exc:
            raise HTTPException(status_code=403, detail=exc.reason) from exc

    # ---- MCP Switcher ----
    @router.get("/mcp")
    async def get_mcp_status(request: Request) -> dict[str, Any]:
        rt = _runtime(request)
        return await rt.command_bus.execute("get_mcp_status", {}, actor="ui")

    @router.post("/mcp/rescan")
    async def rescan_mcp(request: Request) -> dict[str, Any]:
        rt = _runtime(request)
        return await rt.command_bus.execute("rescan_mcp", {}, actor="ui")

    @router.post("/mcp/servers/{server_id}/toggle")
    async def toggle_mcp_server(
        request: Request,
        server_id: str,
    ) -> list[dict[str, Any]]:
        rt = _runtime(request)
        try:
            return await rt.command_bus.execute(
                "update_mcp_config",
                {"mode": "toggle_server", "server_id": server_id},
                actor="ui",
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @router.post("/mcp/profiles")
    async def create_mcp_profile(
        request: Request,
        body: UpsertMcpProfileBody,
    ) -> list[dict[str, Any]]:
        rt = _runtime(request)
        try:
            return await rt.command_bus.execute(
                "create_mcp_profile",
                {
                    "label": body.label,
                    "description": body.description,
                    "server_ids": body.serverIds,
                },
                actor="ui",
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.put("/mcp/profiles/{profile_id}")
    async def update_mcp_profile(
        request: Request,
        profile_id: str,
        body: UpsertMcpProfileBody,
    ) -> list[dict[str, Any]]:
        rt = _runtime(request)
        try:
            return await rt.command_bus.execute(
                "update_mcp_profile",
                {
                    "profile_id": profile_id,
                    "label": body.label,
                    "description": body.description,
                    "server_ids": body.serverIds,
                },
                actor="ui",
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.delete("/mcp/profiles/{profile_id}")
    async def delete_mcp_profile(
        request: Request,
        profile_id: str,
    ) -> list[dict[str, Any]]:
        rt = _runtime(request)
        try:
            return await rt.command_bus.execute(
                "delete_mcp_profile",
                {"profile_id": profile_id},
                actor="ui",
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @router.post("/mcp/profiles/{profile_id}/apply")
    async def apply_mcp_profile(
        request: Request,
        profile_id: str,
    ) -> list[dict[str, Any]]:
        rt = _runtime(request)
        try:
            return await rt.command_bus.execute(
                "update_mcp_config",
                {"mode": "apply_profile", "profile_id": profile_id},
                actor="ui",
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @router.post("/mcp/client/safe-restart")
    async def safe_restart_client(request: Request) -> dict[str, Any]:
        rt = _runtime(request)
        return await rt.command_bus.execute("restart_ai_client", {}, actor="ui")

    # ---- Projects Scanner ----
    @router.get("/projects")
    async def list_projects(
        request: Request,
        env: Optional[str] = None,
        stack: Optional[str] = None,
    ) -> list[dict[str, Any]]:
        rt = _runtime(request)
        return await rt.command_bus.execute(
            "list_projects",
            {"env": env, "stack": stack},
            actor="ui",
        )

    @router.post("/projects/rescan")
    async def rescan_projects(request: Request) -> list[dict[str, Any]]:
        rt = _runtime(request)
        return await rt.command_bus.execute("rescan_projects", {}, actor="ui")

    @router.post("/projects/{project_id}/action")
    async def run_project_action(
        request: Request,
        project_id: str,
        body: ProjectActionBody,
    ) -> dict[str, Any]:
        rt = _runtime(request)
        try:
            return await rt.command_bus.execute(
                "run_project_action",
                {"project_id": project_id, "action": body.action},
                actor="ui",
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.get("/projects/{project_id}/context")
    async def get_project_context(
        request: Request,
        project_id: str,
    ) -> dict[str, Any]:
        rt = _runtime(request)
        try:
            return await rt.command_bus.execute(
                "get_project_context",
                {"project_id": project_id},
                actor="ui",
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc

    @router.post("/projects/{project_id}/checkpoint")
    async def create_project_checkpoint(
        request: Request,
        project_id: str,
    ) -> dict[str, Any]:
        rt = _runtime(request)
        try:
            return await rt.command_bus.execute(
                "create_git_checkpoint",
                {"project_id": project_id},
                actor="ui",
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc

    # ---- Ideas Engine ----
    @router.get("/ideas")
    async def list_ideas(
        request: Request,
        tag: Optional[str] = None,
        status: Optional[str] = None,
        limit: int = Query(default=50, ge=1, le=100),
    ) -> list[dict[str, Any]]:
        rt = _runtime(request)
        return await rt.command_bus.execute(
            "get_ideas",
            {"tag": tag, "status": status, "limit": limit},
            actor="ui",
        )

    @router.post("/ideas")
    async def add_idea(request: Request, body: AddIdeaBody) -> dict[str, Any]:
        rt = _runtime(request)
        try:
            return await rt.command_bus.execute(
                "capture_idea",
                {"text": body.text, "source": body.source},
                actor="ui",
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.delete("/ideas/{idea_id}")
    async def delete_idea(request: Request, idea_id: str) -> list[dict[str, Any]]:
        rt = _runtime(request)
        return await rt.command_bus.execute(
            "delete_idea",
            {"idea_id": idea_id},
            actor="ui",
        )

    @router.post("/ideas/batch-triage")
    async def batch_triage_inbox(request: Request) -> dict[str, Any]:
        rt = _runtime(request)
        return await rt.command_bus.execute("batch_triage_inbox", {}, actor="ui")

    # ---- Career & Focus Tracks ----
    @router.post("/career/select")
    async def select_career_track(
        request: Request,
        body: SelectCareerBody,
    ) -> dict[str, Any]:
        rt = _runtime(request)
        try:
            active_id = await rt.command_bus.execute(
                "select_career_track",
                {"track_id": body.trackId},
                actor="ui",
            )
            return {"activeTrackId": active_id}
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @router.post("/career/{track_id}/advance")
    async def advance_career_step(
        request: Request,
        track_id: str,
    ) -> list[dict[str, Any]]:
        rt = _runtime(request)
        try:
            return await rt.command_bus.execute(
                "complete_career_step",
                {"track_id": track_id},
                actor="ui",
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @router.post("/career/tracks")
    async def add_career_track(
        request: Request,
        body: AddCareerTrackBody,
    ) -> dict[str, Any]:
        rt = _runtime(request)
        try:
            return await rt.command_bus.execute(
                "add_career_track",
                {
                    "name": body.name,
                    "first_milestone": body.firstMilestone,
                    "total_steps": body.totalSteps,
                },
                actor="ui",
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.patch("/career/tracks/{track_id}")
    async def update_career_track(
        request: Request,
        track_id: str,
        body: UpdateCareerTrackBody,
    ) -> dict[str, Any]:
        rt = _runtime(request)
        try:
            return await rt.command_bus.execute(
                "update_career_track",
                {
                    "track_id": track_id,
                    "name": body.name,
                    "current_milestone": body.currentMilestone,
                    "total_steps": body.totalSteps,
                    "completed_steps": body.completedSteps,
                },
                actor="ui",
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.delete("/career/tracks/{track_id}")
    async def delete_career_track(
        request: Request,
        track_id: str,
    ) -> dict[str, Any]:
        rt = _runtime(request)
        try:
            return await rt.command_bus.execute(
                "delete_career_track",
                {"track_id": track_id},
                actor="ui",
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    # ---- Level 2 Approval Queue ----
    @router.get("/approvals")
    async def list_pending_approvals(request: Request) -> list[dict[str, Any]]:
        rt = _runtime(request)
        return rt.permissions.list_pending()

    @router.post("/approvals/{approval_id}/resolve")
    async def resolve_approval(
        request: Request,
        approval_id: str,
        body: ResolveApprovalBody,
    ) -> dict[str, Any]:
        rt = _runtime(request)
        resolved = await rt.permissions.resolve_approval(
            approval_id, approved=body.approved
        )
        if resolved is None:
            raise HTTPException(
                status_code=404,
                detail=f"Aprobación pendiente no encontrada o expirada: {approval_id}",
            )
        return resolved

    # ---- Storage & Media Guard ----
    @router.get("/storage/scan")
    async def scan_storage(request: Request) -> dict[str, Any]:
        rt = _runtime(request)
        return await rt.command_bus.execute("scan_storage", {"publish": True}, actor="ui")

    @router.post("/storage/clean")
    async def clean_storage(
        request: Request,
        body: StorageCleanBody,
    ) -> dict[str, Any]:
        rt = _runtime(request)
        try:
            return await rt.command_bus.execute(
                "clean_storage",
                {
                    "categories": body.categories,
                    "target_ids": body.targetIds,
                    "confirm_dev_artifacts": body.confirmDevArtifacts,
                    "include_jellyfin": body.includeJellyfin,
                },
                actor="ui",
            )
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/storage/targets")
    async def add_storage_target(
        request: Request,
        body: AddStorageTargetBody,
    ) -> dict[str, Any]:
        rt = _runtime(request)
        try:
            return await rt.command_bus.execute(
                "add_storage_target",
                {
                    "label": body.label,
                    "path": body.path,
                    "tier": body.tier,
                },
                actor="ui",
            )
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.patch("/storage/targets/{target_id}")
    async def toggle_storage_target(
        request: Request,
        target_id: str,
        body: ToggleStorageTargetBody,
    ) -> dict[str, Any]:
        rt = _runtime(request)
        return await rt.command_bus.execute(
            "toggle_storage_target",
            {"target_id": target_id, "enabled": body.enabled},
            actor="ui",
        )

    @router.delete("/storage/targets/{target_id}")
    async def delete_storage_target(
        request: Request,
        target_id: str,
    ) -> dict[str, Any]:
        rt = _runtime(request)
        try:
            return await rt.command_bus.execute(
                "delete_storage_target",
                {"target_id": target_id},
                actor="ui",
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    # ---- Level 1 Undo Execution ----
    @router.post("/actions/undo")
    async def execute_undo_action(
        request: Request,
        body: UndoActionBody,
    ) -> dict[str, Any]:
        rt = _runtime(request)
        try:
            await rt.command_bus.execute(body.action, body.params, actor="ui")
            return {"ok": True, "message": "Acción revertida."}
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    return router
