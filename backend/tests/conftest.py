from __future__ import annotations

from pathlib import Path

import pytest

from app.config import Settings
from app.main import NodeDeckRuntime, create_app


@pytest.fixture
def temp_settings(tmp_path: Path) -> Settings:
    dev_root = tmp_path / "Development"
    ai_root = tmp_path / "Desarrollo con Inteligencia Artificial"
    daily_dir = tmp_path / "ObsidianDaily"
    dev_root.mkdir(parents=True, exist_ok=True)
    ai_root.mkdir(parents=True, exist_ok=True)
    daily_dir.mkdir(parents=True, exist_ok=True)

    return Settings(
        scan_roots=[str(dev_root), str(ai_root)],
        db_path=tmp_path / "data" / "nodedeck.db",
        obsidian_daily_dir=daily_dir,
        mcp_config_path=tmp_path / "data" / "mcp_config.json",
        approval_timeout_seconds=1.5,
        shutdown_dry_run=True,
    )


@pytest.fixture
async def runtime(temp_settings: Settings) -> NodeDeckRuntime:
    rt = NodeDeckRuntime(temp_settings)
    await rt.startup(start_watchers=False)
    try:
        yield rt
    finally:
        await rt.shutdown()


@pytest.fixture
def test_app(temp_settings: Settings):
    return create_app(temp_settings, start_watchers=False)
