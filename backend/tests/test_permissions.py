from __future__ import annotations

import asyncio
from pathlib import Path

import pytest

from app.core.permissions import ApprovalDeniedError
from app.main import NodeDeckRuntime


async def test_level2_agent_action_blocks_until_explicit_approval(
    runtime: NodeDeckRuntime,
) -> None:
    runtime.agents_watcher.set_override_count(0)
    received_events: list[dict] = []

    async def listener(envelope: dict) -> None:
        received_events.append(envelope)

    await runtime.event_bus.subscribe(listener)
    try:
        agent_task = asyncio.create_task(
            runtime.command_bus.execute(
                "restart_ai_client",
                {},
                actor="agent",
                approval_timeout_seconds=2.0,
            )
        )

        # Wait briefly for pending approval request to be registered & broadcast.
        for _ in range(20):
            pending = runtime.permissions.list_pending()
            if pending:
                break
            await asyncio.sleep(0.05)

        pending = runtime.permissions.list_pending()
        assert len(pending) == 1
        approval_id = pending[0]["id"]
        assert pending[0]["action"] == "restart_ai_client"
        assert any(ev["type"] == "approval_requested" for ev in received_events)

        resolved = await runtime.permissions.resolve_approval(
            approval_id, approved=True
        )
        assert resolved is not None
        assert resolved["approved"] is True

        result = await agent_task
        assert result["ok"] is True
    finally:
        await runtime.event_bus.unsubscribe(listener)


async def test_level2_agent_action_denied_on_rejection(
    runtime: NodeDeckRuntime,
) -> None:
    agent_task = asyncio.create_task(
        runtime.command_bus.execute(
            "restart_ai_client",
            {},
            actor="agent",
            approval_timeout_seconds=2.0,
        )
    )

    for _ in range(20):
        pending = runtime.permissions.list_pending()
        if pending:
            break
        await asyncio.sleep(0.05)

    approval_id = runtime.permissions.list_pending()[0]["id"]
    await runtime.permissions.resolve_approval(approval_id, approved=False)

    with pytest.raises(ApprovalDeniedError):
        await agent_task


async def test_cwd_outside_scan_roots_escalates_and_auto_denies_on_timeout(
    runtime: NodeDeckRuntime,
    tmp_path: Path,
) -> None:
    outside_dir = tmp_path.parent / "outside-root-check"
    with pytest.raises(ApprovalDeniedError):
        await runtime.command_bus.execute(
            "register_script",
            {
                "name": "Outside Command",
                "command": "python -c \"print('hi')\"",
                "cwd": str(outside_dir),
                "auto_start": False,
            },
            actor="agent",
            approval_timeout_seconds=0.2,
        )

    # Ensure audit_log recorded the denial.
    audit_rows = await runtime.db.fetchall(
        "SELECT * FROM audit_log WHERE action = ? AND status = 'denied'",
        ("register_script",),
    )
    assert len(audit_rows) >= 1
