from __future__ import annotations

import json
import sqlite3
import subprocess
import sys
from pathlib import Path

from app.config import Settings
from app.core.database import Database
from app.core.event_bus import EventBus
from app.desktop.monitors import (
    MIN_WINDOW_HEIGHT,
    MIN_WINDOW_WIDTH,
    MonitorWorkArea,
    clamp_window_rect,
    compute_dock_geometry,
    compute_work_area_maximize,
)
from app.modules.career import CareerManager
from app.modules.mcp_manager import McpManager, inspect_switch_script
from app.modules.settings import RuntimeSettingsManager


async def test_real_mcp_discovery_zero_hardcoded_and_editable_profiles(
    tmp_path: Path,
) -> None:
    mcps_dir = tmp_path / "mcps"
    (mcps_dir / "blender-mcp").mkdir(parents=True)
    (mcps_dir / "blender-mcp" / "server.py").write_text("# blender mcp", encoding="utf-8")
    (mcps_dir / "obsidian-bridge").mkdir(parents=True)
    (mcps_dir / "obsidian-bridge" / "index.js").write_text("// node mcp", encoding="utf-8")

    host_cfg = tmp_path / "claude_desktop_config.json"
    host_cfg.write_text(
        json.dumps(
            {
                "mcpServers": {
                    "blender-mcp": {"command": "python", "args": ["server.py"]},
                }
            }
        ),
        encoding="utf-8",
    )

    switch_script = tmp_path / "mcp_switch.py"
    switch_script.write_text(
        f'CONFIG_PATH = r"{host_cfg}"\nMCP_DIR = r"{mcps_dir}"\n',
        encoding="utf-8",
    )

    inspected = inspect_switch_script(switch_script)
    assert inspected["config_path"] == host_cfg

    db = Database(tmp_path / "nodedeck.db")
    await db.connect()
    try:
        settings = Settings(
            db_path=tmp_path / "nodedeck.db",
            mcp_directory=mcps_dir,
            mcp_switch_script=switch_script,
            mcp_config_path=tmp_path / "fallback_mcp.json",
        )
        manager = McpManager(
            settings=settings,
            event_bus=EventBus(),
            active_agents_provider=lambda: 0,
            db=db,
        )
        await manager.initialize()

        ids = {s["id"] for s in manager.list_servers()}
        assert ids == {"blender-mcp", "obsidian-bridge"}
        # Zero hardcoded fake servers
        for fake in ("github", "filesystem", "postgres", "playwright"):
            assert fake not in ids

        # Toggle blender-mcp OFF -> removed from host JSON but preserved in disabled store
        updated = await manager.toggle_server("blender-mcp")
        blender = next(s for s in updated if s["id"] == "blender-mcp")
        assert blender["enabled"] is False
        disk_cfg = json.loads(host_cfg.read_text(encoding="utf-8"))
        assert "blender-mcp" not in disk_cfg["mcpServers"]

        # Toggle back ON -> restored cleanly
        updated_on = await manager.toggle_server("blender-mcp")
        blender_on = next(s for s in updated_on if s["id"] == "blender-mcp")
        assert blender_on["enabled"] is True

        # Editable profiles CRUD persisted in SQLite
        profiles = await manager.create_profile("3D Scene", "Blender work", ["blender-mcp"])
        assert any(p["label"] == "3D Scene" for p in profiles)
        created_id = next(p["id"] for p in profiles if p["label"] == "3D Scene")
        profiles_after_del = await manager.delete_profile(created_id)
        assert not any(p["id"] == created_id for p in profiles_after_del)
    finally:
        await db.close()


async def test_flexible_career_crud_delete_all_does_not_reseed(tmp_path: Path) -> None:
    db = Database(tmp_path / "career.db")
    await db.connect()
    try:
        bus = EventBus()
        mgr = CareerManager(db=db, event_bus=bus)
        await mgr.initialize()

        tracks, active_id = await mgr.list_tracks()
        assert len(tracks) >= 1

        # Edit active track
        edited = await mgr.update_track(
            active_id,
            name="Ruta Editada",
            current_milestone="Hito custom",
            total_steps=12,
            completed_steps=3,
        )
        assert any(
            t["id"] == active_id and t["name"] == "Ruta Editada" and t["totalSteps"] == 12
            for t in edited["tracks"]
        )

        # Delete ALL tracks
        for t in list(edited["tracks"]):
            await mgr.delete_track(t["id"])

        remaining, remaining_active = await mgr.list_tracks()
        assert remaining == []
        assert remaining_active == ""

        # Re-initialize on restart -> MUST NOT re-seed defaults!
        mgr2 = CareerManager(db=db, event_bus=bus)
        await mgr2.initialize()
        after_restart, _ = await mgr2.list_tracks()
        assert after_restart == []
    finally:
        await db.close()


async def test_runtime_settings_persistence_and_validation(tmp_path: Path) -> None:
    db = Database(tmp_path / "settings.db")
    await db.connect()
    try:
        existing_dir = tmp_path / "real_mcps"
        existing_dir.mkdir()
        cfg = Settings(db_path=tmp_path / "settings.db")
        mgr = RuntimeSettingsManager(settings=cfg, db=db, event_bus=EventBus())
        await mgr.initialize()

        updated = await mgr.update_settings(
            {
                "mcpDirectory": str(existing_dir),
                "hideCareerBar": True,
                "scanRoots": [str(existing_dir)],
            }
        )
        assert updated["hideCareerBar"] is True
        checks = mgr.validate_paths(updated)
        by_key = {item["key"]: item for item in checks}
        assert by_key["mcpDirectory"]["status"] == "ok"
        assert by_key["scanRoots"]["status"] == "ok"
    finally:
        await db.close()


def test_query_ideas_cli_stdlib_output(tmp_path: Path) -> None:
    db_file = tmp_path / "ideas.db"
    conn = sqlite3.connect(db_file)
    conn.execute(
        """
        CREATE TABLE ideas (
            id TEXT PRIMARY KEY,
            raw_text TEXT NOT NULL,
            clean_text TEXT NOT NULL,
            target_file TEXT NOT NULL,
            matched_rule TEXT NOT NULL,
            tags_json TEXT NOT NULL,
            status TEXT NOT NULL,
            source TEXT NOT NULL,
            obsidian_synced INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        INSERT INTO ideas VALUES
        ('i1', '#mc Probar Lithium', 'Probar Lithium', 'minecraft.md', 'Prefijo #mc', '["minecraft"]', 'categorized', 'text', 0, '2026-11-29 12:00'),
        ('i2', 'Idea inbox suelta', 'Idea inbox suelta', 'inbox.md', 'inbox', '["inbox"]', 'inbox', 'text', 0, '2026-11-29 12:05')
        """
    )
    conn.commit()
    conn.close()

    script_path = Path(__file__).resolve().parents[1] / "scripts" / "query_ideas.py"
    res = subprocess.run(
        [sys.executable, str(script_path), "--db", str(db_file), "--tag", "minecraft"],
        capture_output=True,
        text=True,
        check=True,
    )
    assert "Probar Lithium" in res.stdout
    assert "Idea inbox suelta" not in res.stdout


def test_dpi_aware_docking_and_work_area_maximize() -> None:
    monitors = [
        MonitorWorkArea(left=-1080, top=0, right=0, bottom=1880, is_primary=False, dpi_x=144, dpi_y=144),
        MonitorWorkArea(left=0, top=0, right=1920, bottom=1040, is_primary=True, dpi_x=120, dpi_y=120),
    ]

    # Logical DPI conversion (150% -> scale 1.5)
    dock_logical = compute_dock_geometry(monitors, logical_size=True)
    assert dock_logical.strategy == "portrait-top-half"
    assert dock_logical.x == -1080
    assert dock_logical.width == 720  # 1080 / 1.5
    assert dock_logical.height == 627  # 940 / 1.5

    # Work-area maximize respects rcWork (bottom=1040, not 1080 fullscreen)
    maximized = compute_work_area_maximize(monitors, current_x=500, current_y=300)
    assert maximized.x == 0
    assert maximized.y == 0
    assert maximized.width == 1920
    assert maximized.height == 1040

    # Strict minimum clamp prevents tiny collapsed window
    _, _, w, h = clamp_window_rect(100, 100, 120, 90, monitors)
    assert w >= MIN_WINDOW_WIDTH
    assert h >= MIN_WINDOW_HEIGHT
