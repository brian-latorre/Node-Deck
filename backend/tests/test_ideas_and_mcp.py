from __future__ import annotations

from datetime import datetime
from pathlib import Path

from app.main import NodeDeckRuntime


async def test_ideas_multi_tag_sqlite_and_daily_obsidian_mirror(
    runtime: NodeDeckRuntime,
) -> None:
    created = await runtime.command_bus.execute(
        "capture_idea",
        {
            "text": "Conectar flujo #node-red con servidor #minecraft",
            "source": "text",
        },
        actor="ui",
    )
    assert set(created["tags"]) == {"node-red", "minecraft"}
    assert created["targetFile"] == "minecraft.md"

    # Query cleanly by either tag in SQLite.
    by_nodered = await runtime.command_bus.execute(
        "get_ideas",
        {"tag": "node-red", "status": "all", "limit": 20},
        actor="ui",
    )
    by_minecraft = await runtime.command_bus.execute(
        "get_ideas",
        {"tag": "minecraft", "status": "all", "limit": 20},
        actor="ui",
    )
    assert len(by_nodered) == 1
    assert len(by_minecraft) == 1
    assert by_nodered[0]["id"] == created["id"]
    assert by_minecraft[0]["id"] == created["id"]

    # Verify exactly 1 line appended to the temp daily Markdown file.
    daily_dir = runtime.settings.obsidian_daily_dir
    assert daily_dir is not None
    today_file = Path(daily_dir) / f"{datetime.now().strftime('%Y-%m-%d')}.md"
    assert today_file.exists()
    lines = today_file.read_text(encoding="utf-8").splitlines()
    assert len(lines) == 1
    assert "#node-red" in lines[0]
    assert "#minecraft" in lines[0]


async def test_mcp_toolkit_returns_compact_schema_and_respects_restart_lock(
    runtime: NodeDeckRuntime,
) -> None:
    await runtime.mcp_toolkit.capture_idea("Nota sin etiqueta para inbox")
    inbox_ideas = await runtime.mcp_toolkit.get_ideas(status="inbox", limit=20)
    assert len(inbox_ideas) == 1
    assert set(inbox_ideas[0].keys()) == {
        "id",
        "content",
        "tags",
        "status",
        "file",
        "createdAt",
    }

    dev_root = Path(runtime.settings.scan_roots[0])
    reg = await runtime.mcp_toolkit.register_script_draft(
        name="Compact MCP Worker",
        command="python -c \"print('compact')\"",
        cwd=str(dev_root),
    )
    assert reg["ok"] is True

    services = await runtime.mcp_toolkit.list_services()
    assert any(s["id"] == reg["id"] for s in services)
    first = services[0]
    assert set(first.keys()) == {"id", "name", "status", "policy", "pid", "cpu", "ramMb"}

    # Active agent lock blocks restart cleanly.
    runtime.agents_watcher.set_override_count(2)
    mcp_status = await runtime.mcp_toolkit.get_mcp_status()
    assert mcp_status["restartLocked"] is True
    assert mcp_status["activeAgents"] == 2
    restart_res = await runtime.command_bus.execute("restart_ai_client", {}, actor="ui")
    assert restart_res["ok"] is False
