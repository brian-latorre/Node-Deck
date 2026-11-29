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

        # Level 1 emits a WebSocket action notice with undo metadata.
        if level == PermissionLevel.AUTONOMOUS_REVERSIBLE:
            undo_meta: Optional[dict[str, Any]] = None
            builder = self._undo_builders.get(action)
            if builder is not None:
                undo_meta = builder(payload, result)
            await self.event_bus.publish(
                "action_notice",
                {
                    "action": action,
                    "actor": actor,
                    "summary": summary,
                    "undo": undo_meta,
                },
            )

        return result

    @staticmethod
    def _build_summary(
        action: str,
        params: dict[str, Any],
        escalation_reason: Optional[str],
    ) -> str:
        compact_parts = [
            f"{k}={str(v)[:60]}"
            for k, v in params.items()
            if v is not None and k != "logs"
        ]
        detail = ", ".join(compact_parts[:4])
        base = f"{action}({detail})" if detail else action
        if escalation_reason:
            return f"{base} [{escalation_reason}]"
        return base
