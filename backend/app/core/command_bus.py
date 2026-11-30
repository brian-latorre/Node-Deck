from __future__ import annotations

from typing import Any, Callable, Coroutine, Optional

from app.core.database import Database
from app.core.event_bus import EventBus, utc_now_iso
from app.core.permissions import (
    ApprovalDeniedError,
    PermissionGuard,
    PermissionLevel,
)


ActionHandler = Callable[[dict[str, Any]], Coroutine[Any, Any, Any]]
UndoMetaBuilder = Callable[[dict[str, Any], Any], Optional[dict[str, Any]]]


class CommandBus:
    """Single audited execution gateway shared by REST, WebSocket, and MCP."""

    def __init__(
        self,
        *,
        db: Database,
        permissions: PermissionGuard,
        event_bus: EventBus,
    ) -> None:
        self.db = db
        self.permissions = permissions
        self.event_bus = event_bus
        self._handlers: dict[str, ActionHandler] = {}
        self._undo_builders: dict[str, UndoMetaBuilder] = {}

    def register(
        self,
        action: str,
        handler: ActionHandler,
        undo_builder: Optional[UndoMetaBuilder] = None,
    ) -> None:
        self._handlers[action] = handler
        if undo_builder is not None:
            self._undo_builders[action] = undo_builder

    async def execute(
        self,
        action: str,
        params: Optional[dict[str, Any]] = None,
        *,
        actor: str = "ui",
        approval_timeout_seconds: Optional[float] = None,
    ) -> Any:
        payload = dict(params or {})
        handler = self._handlers.get(action)
        if handler is None:
            raise KeyError(f"Acción no registrada en CommandBus: {action}")

        level, escalation_reason = self.permissions.classify_action(action, payload)
        summary = self._build_summary(action, payload, escalation_reason)

        # Level 2 requires explicit UI approval whenever initiated by an AI agent.
        if level == PermissionLevel.EXPLICIT_APPROVAL and actor == "agent":
            try:
                await self.permissions.request_approval(
                    action=action,
                    actor=actor,
                    summary=summary,
                    params=payload,
                    timeout_seconds=approval_timeout_seconds,
                )
            except ApprovalDeniedError as exc:
                await self.db.append_audit(
                    timestamp=utc_now_iso(),
                    actor=actor,
                    level=int(level),
                    action=action,
                    status="denied",
                    summary=exc.reason,
                )
                raise

        try:
            result = await handler(payload)
        except Exception as exc:
            await self.db.append_audit(
                timestamp=utc_now_iso(),
                actor=actor,
                level=int(level),
                action=action,
                status="error",
                summary=f"{summary} -> {exc}",
            )
            raise

        await self.db.append_audit(
            timestamp=utc_now_iso(),
            actor=actor,
            level=int(level),
            action=action,
            status="ok",
            summary=summary,
        )

        # Level 1 emits agent_action_toast with undo metadata for UI feedback.
        if level == PermissionLevel.AUTONOMOUS_REVERSIBLE:
            undo_meta: Optional[dict[str, Any]] = None
            builder = self._undo_builders.get(action)
            if builder is not None:
                undo_meta = builder(payload, result)
            normalized_actor = "agent" if actor == "agent" else "user"
            toast_payload: dict[str, Any] = {
                "action": action,
                "summary": self._build_human_summary(action, payload, result),
                "actor": normalized_actor,
                "undoable": undo_meta is not None,
            }
            if undo_meta is not None:
                toast_payload["undoPayload"] = undo_meta
            await self.event_bus.publish("agent_action_toast", toast_payload)

        return result

    @staticmethod
    def _build_human_summary(
        action: str,
        params: dict[str, Any],
        result: Any,
    ) -> str:
        if action == "capture_idea" and isinstance(result, dict):
            return f"Idea guardada en ideas/{result.get('targetFile', 'inbox.md')}."
        if action == "start_service" and isinstance(result, dict):
            return f"Servicio iniciado: {result.get('name', params.get('service_id', ''))}."
        if action == "stop_service" and isinstance(result, dict):
            return f"Servicio detenido: {result.get('name', params.get('service_id', ''))}."
        if action == "restart_service" and isinstance(result, dict):
            return f"Servicio reiniciado: {result.get('name', params.get('service_id', ''))}."
        if action == "register_script" and isinstance(result, dict):
            return f"Script registrado: {result.get('name', params.get('name', ''))}."
        if action == "complete_career_step":
            return "Hito de estudio avanzado en la ruta activa."
        if action == "batch_triage_inbox" and isinstance(result, dict):
            return f"{result.get('movedCount', 0)} notas clasificadas desde inbox."
        if action == "clean_storage" and isinstance(result, dict):
            return f"Caché liberada: {result.get('freedMb', 0)} MB ({result.get('deletedCount', 0)} archivos)."
        return f"Acción completada: {action}."

    @staticmethod
    def _build_summary(
        action: str,
        params: dict[str, Any],
        escalation_reason: Optional[str],
    ) -> str:
        sensitive_keys = {"jellyfinapikey", "api_key", "apikey", "token", "secret", "password"}
        compact_parts = [
            f"{k}=***" if k.lower() in sensitive_keys else f"{k}={str(v)[:60]}"
            for k, v in params.items()
            if v is not None and k != "logs"
        ]
        detail = ", ".join(compact_parts[:4])
        base = f"{action}({detail})" if detail else action
        if escalation_reason:
            return f"{base} [{escalation_reason}]"
        return base
