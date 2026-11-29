from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any
from unittest.mock import patch

import httpx
import pytest
from starlette.testclient import TestClient

from app.main import NodeDeckRuntime, create_app


def test_ws_level2_approval_lifecycle_and_resolution(tmp_path: Path) -> None:
    """Connects over /ws, triggers Level 2 agent action, verifies approval_requested -> resolve -> approval_resolved."""
    from app.config import Settings

    root_dev = tmp_path / "Development"
    root_ai = tmp_path / "Desarrollo con Inteligencia Artificial"
    root_dev.mkdir(parents=True)
    root_ai.mkdir(parents=True)

    settings = Settings(
        db_path=tmp_path / "data" / "nodedeck.db",
        scan_roots_raw=f"{root_dev};{root_ai}",
        mcp_config_path=tmp_path / "mcp_config.json",
        claude_transcript_path=tmp_path / "transcript.jsonl",
        obsidian_daily_dir=None,
    )
    app = create_app(settings)

    with TestClient(app) as client:
        runtime: NodeDeckRuntime = app.state.runtime
        runtime.agents_watcher.set_override_count(0)

        with client.websocket_connect("/ws") as ws:
            initial = ws.receive_json()
            assert initial["type"] == "snapshot"
            assert "pendingApprovals" in initial["payload"]

            # Schedule a Level 2 agent action on the app's running event loop.
            portal = client.portal
            assert portal is not None

            async def trigger_and_wait() -> dict[str, Any]:
                return await runtime.command_bus.execute(
                    "restart_ai_client",
                    {},
                    actor="agent",
                    approval_timeout_seconds=5.0,
                )

            future = portal.start_task_soon(trigger_and_wait)

            approval_event = None
            for _ in range(10):
                msg = ws.receive_json()
                if msg["type"] == "approval_requested":
                    approval_event = msg
                    break

            assert approval_event is not None
            approval = approval_event["payload"]["approval"]
            approval_id = approval["id"]
            assert approval["action"] == "restart_ai_client"

            # Resolve via REST endpoint just like ApprovalBanner.tsx does.
            res = client.post(
                f"/api/approvals/{approval_id}/resolve",
                json={"approved": True},
            )
            assert res.status_code == 200
            body = res.json()
            assert body["approvalId"] == approval_id
            assert body["approved"] is True
            assert body["status"] == "approved"

            resolved_event = None
            for _ in range(10):
                msg = ws.receive_json()
                if msg["type"] == "approval_resolved":
                    resolved_event = msg
                    break

            assert resolved_event is not None
            assert resolved_event["payload"]["approvalId"] == approval_id
            assert resolved_event["payload"]["approved"] is True
            assert resolved_event["payload"]["status"] == "approved"

            action_result = future.result(timeout=5)
            assert action_result["ok"] is True


async def test_level1_mcp_capture_idea_broadcasts_toast_and_undo_deletes_note(
    runtime: NodeDeckRuntime,
    api_client: httpx.AsyncClient,
) -> None:
    events: list[dict[str, Any]] = []

    async def listener(envelope: dict[str, Any]) -> None:
        events.append(envelope)

    await runtime.event_bus.subscribe(listener)
    try:
        note = await runtime.command_bus.execute(
            "capture_idea",
            {"text": "#node-red #minecraft automatizar reinicio nocturno", "source": "text"},
            actor="agent",
        )
        assert "node-red" in note["tags"]
        assert "minecraft" in note["tags"]

        idea_added_events = [e for e in events if e["type"] == "idea_added"]
        toast_events = [e for e in events if e["type"] == "agent_action_toast"]
        assert len(idea_added_events) >= 1
        assert idea_added_events[-1]["payload"]["idea"]["id"] == note["id"]
        assert len(toast_events) >= 1
        toast_payload = toast_events[-1]["payload"]
        assert toast_payload["actor"] == "agent"
        assert toast_payload["undoable"] is True
        assert toast_payload["undoPayload"] == {
            "action": "delete_idea",
            "params": {"idea_id": note["id"]},
        }

        # Undo via POST /api/actions/undo
        undo_res = await api_client.post(
            "/api/actions/undo",
            json=toast_payload["undoPayload"],
        )
        assert undo_res.status_code == 200
        assert undo_res.json()["ok"] is True

        idea_deleted_events = [e for e in events if e["type"] == "idea_deleted"]
        assert len(idea_deleted_events) >= 1
        assert idea_deleted_events[-1]["payload"]["ideaId"] == note["id"]

        snap = await api_client.get("/api/snapshot")
        assert not any(i["id"] == note["id"] for i in snap.json()["ideas"])
    finally:
        await runtime.event_bus.unsubscribe(listener)


async def test_project_action_handles_windows_spaced_path_without_shell(
    runtime: NodeDeckRuntime,
    api_client: httpx.AsyncClient,
) -> None:
    ai_root = runtime.settings.scan_roots[1]
    spaced_project = ai_root / "Mi Proyecto Con Espacios"
    spaced_project.mkdir(parents=True, exist_ok=True)
    (spaced_project / "package.json").write_text(
        '{"name": "mi-proyecto", "scripts": {"dev": "vite"}}',
        encoding="utf-8",
    )

    projects = await runtime.scanner.scan()
    target = next((p for p in projects if p["name"] == "Mi Proyecto Con Espacios"), None)
    assert target is not None

    with patch("app.modules.scanner.subprocess.Popen") as mock_popen:
        res = await api_client.post(
            f"/api/projects/{target['id']}/action",
            json={"action": "terminal"},
        )
        assert res.status_code == 200
        assert res.json()["ok"] is True
        assert mock_popen.called
        call_args, call_kwargs = mock_popen.call_args
        argv = call_args[0]
        assert isinstance(argv, list)
        assert call_kwargs.get("shell", False) is False
        assert Path(call_kwargs["cwd"]).resolve() == spaced_project.resolve()
