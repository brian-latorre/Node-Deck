from __future__ import annotations

import asyncio
import json
from pathlib import Path

import psutil

from app.main import NodeDeckRuntime


async def test_service_lifecycle_captures_stdout_and_cleans_up_process(
    runtime: NodeDeckRuntime,
) -> None:
    dev_root = Path(runtime.settings.scan_roots[0])

    registered = await runtime.command_bus.execute(
        "register_script",
        {
            "name": "Dummy Echo Worker",
            "command": "python -c \"import time; print('ready', flush=True); time.sleep(5)\"",
            "cwd": str(dev_root),
            "auto_start": False,
            "policy": "ephemeral",
        },
        actor="ui",
    )
    service_id = registered["id"]
    assert registered["status"] == "STOPPED"

    started = await runtime.command_bus.execute(
        "start_service",
        {"service_id": service_id},
        actor="ui",
    )
    assert started["status"] == "RUNNING"
    pid = started["pid"]
    assert pid is not None

    # Poll ring buffer briefly until stdout 'ready' arrives.
    captured_lines: list[str] = []
    for _ in range(30):
        logs_payload = await runtime.command_bus.execute(
            "get_service_logs",
            {"service_id": service_id, "lines": 30},
            actor="ui",
        )
        captured_lines = logs_payload["lines"]
        if any("ready" in line for line in captured_lines):
            break
        await asyncio.sleep(0.1)

    assert any("ready" in line for line in captured_lines)

    stopped = await runtime.command_bus.execute(
        "stop_service",
        {"service_id": service_id},
        actor="ui",
    )
    assert stopped["status"] == "STOPPED"
    assert stopped["pid"] is None

    # Verify zero orphan process remains.
    await asyncio.sleep(0.1)
    assert not psutil.pid_exists(pid)


async def test_project_scanner_detects_stack_and_manifest(
    runtime: NodeDeckRuntime,
) -> None:
    dev_root = Path(runtime.settings.scan_roots[0])
    fixture_proj = dev_root / "sample-fullstack-app"
    fixture_proj.mkdir(parents=True, exist_ok=True)

    (fixture_proj / "package.json").write_text(
        json.dumps({"name": "sample-web", "dependencies": {"react": "^19.0.0"}}),
        encoding="utf-8",
    )
    (fixture_proj / "pyproject.toml").write_text(
        '[project]\nname = "sample-api"\ndependencies = ["fastapi"]\n',
        encoding="utf-8",
    )
    (fixture_proj / "nodedeck.manifest.json").write_text(
        json.dumps(
            {
                "schemaVersion": "1.0",
                "services": [
                    {
                        "id": "sample-manifest-worker",
                        "name": "Sample Manifest Worker",
                        "command": "python -c \"print('ok')\"",
                        "cwd": str(fixture_proj),
                        "autoStart": False,
                        "policy": "on-demand",
                    }
                ],
            }
        ),
        encoding="utf-8",
    )

    projects = await runtime.command_bus.execute("rescan_projects", {}, actor="ui")
    found = next((p for p in projects if p["name"] == "sample-fullstack-app"), None)
    assert found is not None
    assert "React" in found["stack"]
    assert "Python" in found["stack"]
    assert "FastAPI" in found["stack"]

    # Manifest service must have been auto-discovered by the scanner.
    services = await runtime.command_bus.execute("list_services", {}, actor="ui")
    assert any(s["id"] == "sample-manifest-worker" for s in services)
