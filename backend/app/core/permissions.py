from __future__ import annotations

import asyncio
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from enum import IntEnum
from typing import Any, Optional

from app.config import Settings
from app.core.event_bus import EventBus


class PermissionLevel(IntEnum):
    READ_ONLY = 0
    AUTONOMOUS_REVERSIBLE = 1
    EXPLICIT_APPROVAL = 2


class ApprovalDeniedError(PermissionError):
    """Raised when a Level 2 action is rejected or times out."""

    def __init__(self, approval_id: str, reason: str) -> None:
        super().__init__(reason)
        self.approval_id = approval_id
        self.reason = reason


@dataclass
class PendingApproval:
    id: str
    action: str
    actor: str
    summary: str
    params_preview: dict[str, Any]
    created_at: str
    expires_at: str
    status: str = "pending"
    future: asyncio.Future[bool] = field(repr=False, default_factory=lambda: asyncio.get_running_loop().create_future())

    def to_public_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "action": self.action,
            "actor": self.actor,
            "summary": self.summary,
            "paramsPreview": self.params_preview,
            "createdAt": self.created_at,
            "expiresAt": self.expires_at,
            "status": self.status,
        }


# Static action level map; dynamic escalation also applies when cwd is outside SCAN_ROOTS.
ACTION_LEVELS: dict[str, PermissionLevel] = {
    # Level 0: Autonomous Read-Only
    "get_snapshot": PermissionLevel.READ_ONLY,
    "list_services": PermissionLevel.READ_ONLY,
    "get_service_logs": PermissionLevel.READ_ONLY,
    "list_projects": PermissionLevel.READ_ONLY,
    "rescan_projects": PermissionLevel.READ_ONLY,
    "get_ideas": PermissionLevel.READ_ONLY,
    "get_mcp_status": PermissionLevel.READ_ONLY,
    "get_telemetry_summary": PermissionLevel.READ_ONLY,
    "get_career_status": PermissionLevel.READ_ONLY,
    "get_settings": PermissionLevel.READ_ONLY,
    "validate_settings_paths": PermissionLevel.READ_ONLY,
    "rescan_mcp": PermissionLevel.READ_ONLY,
    "get_project_context": PermissionLevel.READ_ONLY,
    "list_detected_services": PermissionLevel.READ_ONLY,
    "scan_storage": PermissionLevel.READ_ONLY,
    "get_local_config": PermissionLevel.READ_ONLY,
    "get_desktop_integration": PermissionLevel.READ_ONLY,
    # Level 1: Autonomous Reversible
    "start_service": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "stop_service": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "restart_service": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "register_script": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "capture_idea": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "delete_idea": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "batch_triage_inbox": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "select_career_track": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "complete_career_step": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "add_career_track": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "update_career_track": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "delete_career_track": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "run_project_action": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "create_git_checkpoint": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "set_agents_lock_override": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "create_mcp_profile": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "update_mcp_profile": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "delete_mcp_profile": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "clean_storage": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "add_storage_target": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "toggle_storage_target": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "delete_storage_target": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "reload_local_config": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "init_local_config": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "set_windows_startup": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    "install_desktop_shortcuts": PermissionLevel.AUTONOMOUS_REVERSIBLE,
    # Level 2: Explicit UI Approval Required when actor == "agent"
    "restart_ai_client": PermissionLevel.EXPLICIT_APPROVAL,
    "update_mcp_config": PermissionLevel.EXPLICIT_APPROVAL,
    "update_settings": PermissionLevel.EXPLICIT_APPROVAL,
    "delete_service": PermissionLevel.EXPLICIT_APPROVAL,
    "stop_detected_service": PermissionLevel.EXPLICIT_APPROVAL,
    "trigger_self_update": PermissionLevel.EXPLICIT_APPROVAL,
    "arm_shutdown_guard": PermissionLevel.EXPLICIT_APPROVAL,
}


class PermissionGuard:
    """Enforces Level 0/1/2 permission rules and manages pending UI approvals."""

    def __init__(self, settings: Settings, event_bus: EventBus) -> None:
        self.settings = settings
        self.event_bus = event_bus
        self._pending: dict[str, PendingApproval] = {}

    def classify_action(
        self, action: str, params: dict[str, Any]
    ) -> tuple[PermissionLevel, Optional[str]]:
        base_level = ACTION_LEVELS.get(action, PermissionLevel.EXPLICIT_APPROVAL)

        # Escalate storage cleanup to Level 2 whenever Tier 3 (dev_artifacts) is requested.
        if action == "clean_storage":
            cats = params.get("categories") or []
            target_ids = params.get("target_ids") or []
            if (isinstance(cats, list) and "dev_artifacts" in cats) or (
                isinstance(target_ids, list)
                and any(str(tid).startswith("devart-") for tid in target_ids)
            ):
                return (
                    PermissionLevel.EXPLICIT_APPROVAL,
                    "limpieza de dev_artifacts (Nivel 2)",
                )

        # Escalate to Level 2 if any command targets a cwd outside configured SCAN_ROOTS.
        cwd = params.get("cwd")
        if isinstance(cwd, str) and cwd.strip():
            if not self.settings.is_path_within_scan_roots(cwd):
                return (
                    PermissionLevel.EXPLICIT_APPROVAL,
                    f"cwd fuera de SCAN_ROOTS: {cwd}",
                )

        return base_level, None

    def list_pending(self) -> list[dict[str, Any]]:
        return [
            item.to_public_dict()
            for item in self._pending.values()
            if item.status == "pending"
        ]

    async def request_approval(
        self,
        *,
        action: str,
        actor: str,
        summary: str,
        params: dict[str, Any],
        timeout_seconds: Optional[float] = None,
    ) -> bool:
        timeout = (
            timeout_seconds
            if timeout_seconds is not None
            else self.settings.approval_timeout_seconds
        )
        now = datetime.now(timezone.utc)
        expires = now + timedelta(seconds=timeout)
        approval_id = f"apr-{uuid.uuid4().hex[:10]}"

        sensitive_keys = {"jellyfinapikey", "api_key", "apikey", "token", "secret", "password"}
        safe_preview = {
            k: (
                "***"
                if k.lower() in sensitive_keys
                else (str(v)[:120] if not isinstance(v, (int, float, bool)) else v)
            )
            for k, v in params.items()
        }

        record = PendingApproval(
            id=approval_id,
            action=action,
            actor=actor,
            summary=summary,
            params_preview=safe_preview,
            created_at=now.isoformat().replace("+00:00", "Z"),
            expires_at=expires.isoformat().replace("+00:00", "Z"),
        )
        self._pending[approval_id] = record

        await self.event_bus.publish(
            "approval_requested",
            {"approval": record.to_public_dict()},
        )

        try:
            approved = await asyncio.wait_for(record.future, timeout=timeout)
        except asyncio.TimeoutError:
            record.status = "expired"
            self._pending.pop(approval_id, None)
            await self.event_bus.publish(
                "approval_resolved",
                {
                    "approvalId": approval_id,
                    "approved": False,
                    "status": "expired",
                },
            )
            raise ApprovalDeniedError(
                approval_id,
                f"Aprobación expirada tras {int(timeout)}s para '{action}'.",
            )

        self._pending.pop(approval_id, None)
        if not approved:
            raise ApprovalDeniedError(
                approval_id,
                f"Acción '{action}' rechazada por el usuario.",
            )
        return True

    async def resolve_approval(
        self, approval_id: str, approved: bool
    ) -> Optional[dict[str, Any]]:
        record = self._pending.get(approval_id)
        if record is None or record.status != "pending":
            return None

        record.status = "approved" if approved else "rejected"
        if not record.future.done():
            record.future.set_result(approved)

        result = {
            "approvalId": approval_id,
            "approved": approved,
            "status": record.status,
        }
        await self.event_bus.publish("approval_resolved", result)
        return result
