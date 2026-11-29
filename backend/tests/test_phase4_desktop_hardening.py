from __future__ import annotations

import asyncio
import sqlite3
import sys
from pathlib import Path

import pytest

# Ensure backend/ is importable when pytest runs from repo root or backend/
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.migrations import LATEST_SCHEMA_VERSION, run_migrations_sync
from app.core.module_registry import FunctionModuleAdapter, ModuleRegistry
from app.desktop.monitors import MonitorWorkArea, compute_dock_geometry
from app.desktop.single_instance import SingleInstanceGuard


def test_dock_geometry_prefers_left_portrait_top_half_respecting_taskbar() -> None:
    """Given a left 1080x1920 portrait monitor (with 40px taskbar) and primary 1920x1080,
    dock strictly on the top half of the left portrait monitor's work area."""
    monitors = [
        MonitorWorkArea(
            left=0,
            top=0,
            right=1920,
            bottom=1040,
            is_primary=True,
        ),
        MonitorWorkArea(
            left=-1080,
            top=0,
            right=0,
            bottom=1880,  # 1920 - 40px taskbar
            is_primary=False,
        ),
    ]

    dock = compute_dock_geometry(monitors)
    assert dock.strategy == "portrait-top-half"
    assert dock.x == -1080
    assert dock.y == 0
    assert dock.width == 1080
    assert dock.height == 940  # exact top half of rcWork (1880 // 2)


def test_dock_geometry_primary_centered_fallback_without_portrait() -> None:
    """Falls back to centered 1080x960 on primary monitor when no portrait monitor exists."""
    monitors = [
        MonitorWorkArea(
            left=0,
            top=0,
            right=1920,
            bottom=1040,
            is_primary=True,
        )
    ]

    dock = compute_dock_geometry(monitors)
    assert dock.strategy == "primary-centered-fallback"
    assert dock.width == 1080
    assert dock.height == 960
    assert dock.x == (1920 - 1080) // 2
    assert dock.y == (1040 - 960) // 2


def test_dock_geometry_clamps_on_small_laptop_screen() -> None:
    """Clamps fallback dimensions when primary work area is smaller than 1080x960."""
    monitors = [
        MonitorWorkArea(
            left=0,
            top=0,
            right=1366,
            bottom=728,
            is_primary=True,
        )
    ]

    dock = compute_dock_geometry(monitors)
    assert dock.width <= 1366
    assert dock.height <= 728
    assert dock.x >= 0
    assert dock.y >= 0


def test_sqlite_migrations_versioned_idempotent_and_preserves_data(
    tmp_path: Path,
) -> None:
    """Verifies PRAGMA user_version upgrades cleanly from v0/v1 to LATEST without losing rows."""
    db_file = tmp_path / "nodedeck_migration_test.db"

    # Simulate an existing legacy v1 database containing user ideas
    conn = sqlite3.connect(db_file)
    try:
        conn.executescript(
            """
            CREATE TABLE ideas (
                id TEXT PRIMARY KEY,
                raw_text TEXT NOT NULL,
                clean_text TEXT NOT NULL,
                tags_json TEXT NOT NULL,
                category TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'routed',
                target_file TEXT NOT NULL,
                source TEXT NOT NULL DEFAULT 'text',
                matched_rule TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            INSERT INTO ideas (
                id, raw_text, clean_text, tags_json, category, status,
                target_file, source, matched_rule, created_at
            ) VALUES (
                'idea-legacy-1',
                'Revisar pipeline #docker',
                'Revisar pipeline',
                '["docker"]',
                'docker',
                'routed',
                'ideas/docker.md',
                'text',
                '#docker',
                '2026-01-01 10:00'
            );
            PRAGMA user_version = 1;
            """
        )
        conn.commit()

        # First migration pass -> upgrades v1 -> LATEST_SCHEMA_VERSION (2)
        ver1 = run_migrations_sync(conn)
        assert ver1 == LATEST_SCHEMA_VERSION

        # Second migration pass -> completely idempotent
        ver2 = run_migrations_sync(conn)
        assert ver2 == LATEST_SCHEMA_VERSION

        row = conn.execute(
            "SELECT id, clean_text, obsidian_synced FROM ideas WHERE id = ?",
            ("idea-legacy-1",),
        ).fetchone()
        assert row is not None
        assert row[0] == "idea-legacy-1"
        assert row[1] == "Revisar pipeline"
        assert row[2] == 0
    finally:
        conn.close()


def test_single_instance_guard_detects_running_instance(tmp_path: Path) -> None:
    """Ensures a second SingleInstanceGuard cannot acquire the same lock simultaneously."""
    lock_file = tmp_path / "nodedeck_test.lock"
    guard1 = SingleInstanceGuard(
        mutex_name="Local\\NodeDeck_UnitTest_SingleInstance_v1",
        lock_file=lock_file,
    )
    guard2 = SingleInstanceGuard(
        mutex_name="Local\\NodeDeck_UnitTest_SingleInstance_v1",
        lock_file=lock_file,
    )

    assert guard1.acquire() is True
    try:
        assert guard2.acquire() is False
    finally:
        guard2.release()
        guard1.release()

    # Re-acquiring after clean release succeeds
    assert guard2.acquire() is True
    guard2.release()


def test_module_registry_ordered_startup_reverse_shutdown_and_snapshot() -> None:
    """Verifies ModuleRegistry starts modules in registration order and shuts down in reverse."""
    events: list[str] = []

    async def _run() -> dict[str, object]:
        registry = ModuleRegistry()
        registry.register(
            FunctionModuleAdapter(
                module_id="alpha",
                on_startup=lambda: events.append("start:alpha"),
                on_shutdown=lambda: events.append("stop:alpha"),
                snapshot_fn=lambda: {"alphaKey": 1},
            )
        )
        registry.register(
            FunctionModuleAdapter(
                module_id="beta",
                on_startup=lambda: events.append("start:beta"),
                on_shutdown=lambda: events.append("stop:beta"),
                snapshot_fn=lambda: {"betaKey": "ok"},
            )
        )
        await registry.startup_all()
        snap = await registry.collect_snapshot()
        await registry.shutdown_all()
        return snap

    snapshot = asyncio.run(_run())
    assert events == ["start:alpha", "start:beta", "stop:beta", "stop:alpha"]
    assert snapshot == {"alphaKey": 1, "betaKey": "ok"}


@pytest.mark.asyncio
async def test_same_origin_dist_serving_and_window_focus(tmp_path: Path) -> None:
    """Verifies FastAPI serves dist/index.html at /, blocks traversal, and exposes /api/window/focus."""
    import httpx
    from app.config import Settings
    from app.main import create_app

    dist_dir = tmp_path / "dist"
    assets_dir = dist_dir / "assets"
    assets_dir.mkdir(parents=True)
    (dist_dir / "index.html").write_text(
        "<!doctype html><html><body><div id='root'>NodeDeck</div></body></html>",
        encoding="utf-8",
    )
    (assets_dir / "app.js").write_text("console.log('ok');", encoding="utf-8")
    (tmp_path / "secret.txt").write_text("do-not-expose", encoding="utf-8")

    cfg = Settings(
        db_path=tmp_path / "test.db",
        mcp_config_path=tmp_path / "mcp.json",
        scan_roots=[str(tmp_path)],
        dist_dir=dist_dir,
    )
    app = create_app(cfg, start_watchers=False, dist_dir=dist_dir)

    focused_flag = {"called": False}

    def _mock_focus() -> bool:
        focused_flag["called"] = True
        return True

    app.state.runtime.set_window_focus_callback(_mock_focus)

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://127.0.0.1:8765"
        ) as client:
            root_resp = await client.get("/")
            assert root_resp.status_code == 200
            assert "NodeDeck" in root_resp.text

            asset_resp = await client.get("/assets/app.js")
            assert asset_resp.status_code == 200
            assert "console.log" in asset_resp.text

            # Traversal protection
            traversal_resp = await client.get("/../secret.txt")
            assert traversal_resp.status_code == 404

            # API routes stay reachable alongside SPA fallback
            health_resp = await client.get("/api/health")
            assert health_resp.status_code == 200
            assert health_resp.json()["version"] == "0.4.0"

            focus_resp = await client.post("/api/window/focus")
            assert focus_resp.status_code == 200
            assert focus_resp.json() == {"ok": True, "focused": True}
            assert focused_flag["called"] is True
