from __future__ import annotations

from typing import Any

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.core.event_bus import utc_now_iso


def build_ws_router() -> APIRouter:
    router = APIRouter()

    @router.websocket("/ws")
    async def websocket_endpoint(websocket: WebSocket) -> None:
        runtime = websocket.app.state.runtime
        await websocket.accept()

        async def send_envelope(envelope: dict[str, Any]) -> None:
            await websocket.send_json(envelope)

        await runtime.event_bus.subscribe(send_envelope)
        try:
            # Immediately push full initial snapshot matching WsEventEnvelope.
            snapshot = await runtime.build_snapshot()
            await websocket.send_json(
                {
                    "type": "snapshot",
                    "timestamp": utc_now_iso(),
                    "payload": snapshot,
                }
            )

            while True:
                data = await websocket.receive_json()
                if not isinstance(data, dict):
                    continue
                msg_type = data.get("type")

                if msg_type == "ping":
                    await websocket.send_json(
                        {"type": "pong", "timestamp": utc_now_iso(), "payload": {}}
                    )
                elif msg_type == "request_snapshot":
                    fresh = await runtime.build_snapshot()
                    await websocket.send_json(
                        {
                            "type": "snapshot",
                            "timestamp": utc_now_iso(),
                            "payload": fresh,
                        }
                    )
                elif msg_type == "resolve_approval":
                    approval_id = str(data.get("approvalId") or "")
                    approved = bool(data.get("approved", False))
                    if approval_id:
                        await runtime.permissions.resolve_approval(
                            approval_id, approved=approved
                        )
        except WebSocketDisconnect:
            pass
        finally:
            await runtime.event_bus.unsubscribe(send_envelope)

    return router
