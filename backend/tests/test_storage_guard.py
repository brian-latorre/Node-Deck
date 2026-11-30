from __future__ import annotations

import asyncio
import os
import subprocess
import sys
import tempfile
import time
import types
import unittest
from pathlib import Path
from typing import Any, Optional
from unittest import mock

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))


def _ensure_optional_stubs() -> None:
    if "psutil" not in sys.modules:
        try:
            import psutil  # noqa: F401
        except ImportError:
            psutil_stub = types.ModuleType("psutil")
            psutil_stub.Error = Exception
            psutil_stub.NoSuchProcess = Exception
            psutil_stub.AccessDenied = Exception
            psutil_stub.TimeoutExpired = Exception
            psutil_stub.process_iter = lambda *a, **k: []
            psutil_stub.disk_usage = lambda _p: types.SimpleNamespace(
                total=500 * 1024**3,
                used=485 * 1024**3,
                free=15 * 1024**3,
                percent=97.0,
            )
            sys.modules["psutil"] = psutil_stub

    if "aiosqlite" not in sys.modules:
        try:
            import aiosqlite  # noqa: F401
        except ImportError:
            sys.modules["aiosqlite"] = types.ModuleType("aiosqlite")

    if "pydantic" not in sys.modules:
        try:
            import pydantic  # noqa: F401
        except ImportError:
            pyd = types.ModuleType("pydantic")

            class _BaseModel:
                def __init__(self, **kwargs):
                    for k, v in kwargs.items():
                        setattr(self, k, v)

            pyd.BaseModel = _BaseModel
            pyd.Field = lambda default=None, default_factory=None, **kw: (
                default_factory() if default_factory is not None else default
            )
            pyd.field_validator = lambda *a, **kw: (lambda fn: fn)
            sys.modules["pydantic"] = pyd

    if "pydantic_settings" not in sys.modules:
        try:
            import pydantic_settings  # noqa: F401
        except ImportError:
            ps = types.ModuleType("pydantic_settings")

            class _BaseSettings:
                def __init__(self, **kwargs):
                    for k, v in kwargs.items():
                        setattr(self, k, v)

            ps.BaseSettings = _BaseSettings
            ps.SettingsConfigDict = lambda **kw: kw
            sys.modules["pydantic_settings"] = ps

    if "mcp" not in sys.modules:
        try:
            import mcp  # noqa: F401
        except ImportError:
            mcp_mod = types.ModuleType("mcp")
            mcp_server = types.ModuleType("mcp.server")
            mcp_fastmcp = types.ModuleType("mcp.server.fastmcp")

            class _FastMCP:
                def __init__(self, *args: Any, **kwargs: Any) -> None:
                    self.tools: dict[str, Any] = {}

                def tool(self, *args: Any, **kwargs: Any):
                    def _decorator(fn: Any) -> Any:
                        self.tools[fn.__name__] = fn
                        return fn

                    return _decorator

            mcp_fastmcp.FastMCP = _FastMCP
            sys.modules["mcp"] = mcp_mod
            sys.modules["mcp.server"] = mcp_server
            sys.modules["mcp.server.fastmcp"] = mcp_fastmcp


_ensure_optional_stubs()

from app.core.permissions import PermissionGuard, PermissionLevel  # noqa: E402
from app.modules.jellyfin import (  # noqa: E402
    JellyfinClient,
    JellyfinHttpResponse,
    find_cleanup_task_ids,
    parse_jellyfin_sessions,
    validate_jellyfin_url,
)
from app.modules.storage_guard import (  # noqa: E402
    StorageGuardModule,
    clean_path_safely,
    detect_running_media_apps,
    is_dangerous_path,
)
from app.mcp_server.server import NodeDeckMcpToolkit  # noqa: E402


class _InMemoryDb:
    def __init__(self) -> None:
        self._kv: dict[str, Any] = {}

    async def get_kv(self, key: str, default: Any = None) -> Any:
        return self._kv.get(key, default)

    async def set_kv(self, key: str, value: Any) -> None:
        self._kv[key] = value


class _RecordingEventBus:
    def __init__(self) -> None:
        self.events: list[tuple[str, dict[str, Any]]] = []

    async def publish(self, event_type: str, payload: dict[str, Any]) -> None:
        self.events.append((event_type, payload))


def _fake_disk_usage(free_gb: float, total_gb: float = 500.0):
    used_gb = max(0.0, total_gb - free_gb)
    pct = round((used_gb / total_gb) * 100.0, 1) if total_gb > 0 else 0.0
    return lambda _drive: types.SimpleNamespace(
        total=int(total_gb * 1024**3),
        used=int(used_gb * 1024**3),
        free=int(free_gb * 1024**3),
        percent=pct,
    )


class TestStorageGuardPathSafety(unittest.TestCase):
    def test_rejects_drive_roots_system_dirs_profile_roots_and_symlinks(self) -> None:
        blocked_paths = [
            "",
            "C:\\",
            "C:",
            "D:\\",
            "C:\\Windows",
            "C:\\Windows\\System32",
            "C:\\Program Files",
            "C:\\Program Files (x86)\\App",
            "C:\\Users",
            "C:\\Users\\Dev",
            "C:\\Users\\Dev\\Desktop",
            "C:\\Users\\Dev\\AppData",
            "C:\\Users\\Dev\\AppData\\Local",
            "/",
            "/etc",
            str(Path.home()),
        ]
        for raw in blocked_paths:
            dangerous, reason = is_dangerous_path(raw)
            self.assertTrue(dangerous, f"Expected dangerous path to be blocked: {raw}")
            self.assertTrue(bool(reason))

        with tempfile.TemporaryDirectory() as tmp:
            real_dir = Path(tmp) / "real-cache"
            real_dir.mkdir()
            link_dir = Path(tmp) / "link-cache"
            link_dir.symlink_to(real_dir, target_is_directory=True)
            dangerous, _ = is_dangerous_path(link_dir)
            self.assertTrue(dangerous)

            safe_dangerous, _ = is_dangerous_path(real_dir)
            self.assertFalse(safe_dangerous)

    def test_clean_path_safely_skips_permission_error_files(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cache_dir = Path(tmp) / "cache"
            cache_dir.mkdir()
            ok_file = cache_dir / "removable.bin"
            locked_file = cache_dir / "locked.bin"
            ok_file.write_bytes(b"a" * 2048)
            locked_file.write_bytes(b"b" * 1024)

            orig_unlink = Path.unlink

            def _flaky_unlink(self_path: Path, *args: Any, **kwargs: Any) -> None:
                if self_path.name == "locked.bin":
                    raise PermissionError("file in use")
                return orig_unlink(self_path, *args, **kwargs)

            with mock.patch.object(Path, "unlink", _flaky_unlink):
                stats = clean_path_safely(cache_dir, delete_contents_only=True)

            self.assertEqual(stats["freedBytes"], 2048)
            self.assertEqual(stats["deletedCount"], 1)
            self.assertEqual(stats["skippedCount"], 1)
            self.assertFalse(ok_file.exists())
            self.assertTrue(locked_file.exists())


class TestJellyfinConnector(unittest.TestCase):
    def test_validate_url_blocks_invalid_schemes_and_metadata_hosts(self) -> None:
        self.assertEqual(
            validate_jellyfin_url("http://127.0.0.1:8096/"),
            "http://127.0.0.1:8096",
        )
        for bad in (
            "file:///etc/passwd",
            "ftp://127.0.0.1:8096",
            "http://user:pass@127.0.0.1:8096",
            "http://169.254.169.254/latest/meta-data",
        ):
            with self.assertRaises(ValueError):
                validate_jellyfin_url(bad)

    def test_session_parsing_and_active_transcode_lock(self) -> None:
        sessions = [
            {
                "NowPlayingItem": {"Name": "Episode 1"},
                "PlayState": {"PlayMethod": "DirectPlay"},
            },
            {
                "NowPlayingItem": {"Name": "Movie 4K"},
                "PlayState": {"PlayMethod": "Transcode"},
                "TranscodingInfo": {"IsVideoDirect": False},
            },
        ]
        active_streams, active_transcodes = parse_jellyfin_sessions(sessions)
        self.assertEqual(active_streams, 2)
        self.assertEqual(active_transcodes, 1)

        tasks = [
            {"Id": "task-1", "Name": "Clean Transcode Directory", "Key": "DeleteTranscodeDirectory"},
            {"Id": "task-2", "Name": "Clean Cache Directory", "Key": "DeleteCacheFiles"},
            {"Id": "task-3", "Name": "Scan Media Library", "Key": "RefreshLibrary"},
        ]
        self.assertEqual(
            find_cleanup_task_ids(tasks),
            [
                {"id": "task-1", "name": "Clean Transcode Directory"},
                {"id": "task-2", "name": "Clean Cache Directory"},
            ],
        )

        # Case 1: activeTranscodes == 1 -> MUST skip task trigger
        called_posts: list[str] = []

        def _transport_busy(method: str, url: str, headers: dict[str, str], timeout: float) -> JellyfinHttpResponse:
            self.assertEqual(headers.get("X-Emby-Token"), "secret-key-123")
            if url.endswith("/System/Info"):
                return JellyfinHttpResponse(status=200, body={"ServerName": "HomeJellyfin", "Version": "10.9.11"})
            if url.endswith("/Sessions"):
                return JellyfinHttpResponse(status=200, body=sessions)
            if method == "POST":
                called_posts.append(url)
            return JellyfinHttpResponse(status=200, body=tasks)

        client_busy = JellyfinClient(
            base_url="http://127.0.0.1:8096",
            api_key="secret-key-123",
            enabled=True,
            transport=_transport_busy,
        )
        busy_res = asyncio.run(client_busy.trigger_cleanup_tasks())
        self.assertFalse(busy_res["ok"])
        self.assertEqual(busy_res["skipped"], "active_transcodes")
        self.assertEqual(called_posts, [])

        # Case 2: activeTranscodes == 0 -> triggers Clean Transcode + Clean Cache
        def _transport_idle(method: str, url: str, headers: dict[str, str], timeout: float) -> JellyfinHttpResponse:
            if url.endswith("/System/Info"):
                return JellyfinHttpResponse(status=200, body={"ServerName": "HomeJellyfin", "Version": "10.9.11"})
            if url.endswith("/Sessions"):
                return JellyfinHttpResponse(status=200, body=[])
            if url.endswith("/ScheduledTasks"):
                return JellyfinHttpResponse(status=200, body=tasks)
            if method == "POST":
                called_posts.append(url)
                return JellyfinHttpResponse(status=204, body=None)
            return JellyfinHttpResponse(status=200, body=None)

        client_idle = JellyfinClient(
            base_url="http://127.0.0.1:8096",
            api_key="secret-key-123",
            enabled=True,
            transport=_transport_idle,
        )
        idle_res = asyncio.run(client_idle.trigger_cleanup_tasks())
        self.assertTrue(idle_res["ok"])
        self.assertIsNone(idle_res["skipped"])
        self.assertEqual(
            idle_res["triggeredTasks"],
            ["Clean Transcode Directory", "Clean Cache Directory"],
        )
        self.assertEqual(
            called_posts,
            [
                "http://127.0.0.1:8096/ScheduledTasks/Running/task-1",
                "http://127.0.0.1:8096/ScheduledTasks/Running/task-2",
            ],
        )


class TestStorageGuardModuleEndToEnd(unittest.TestCase):
    def _init_git_repo(self, repo: Path, *, dirty: bool = False) -> None:
        repo.mkdir(parents=True, exist_ok=True)

        def _git(*args: str) -> None:
            subprocess.run(
                ["git", *args],
                cwd=str(repo),
                capture_output=True,
                text=True,
                check=True,
            )

        _git("init")
        _git("config", "user.email", "test@nodedeck.local")
        _git("config", "user.name", "NodeDeck Test")
        (repo / ".gitignore").write_text("node_modules/\ndist/\n", encoding="utf-8")
        (repo / "index.js").write_text("console.log('ok');\n", encoding="utf-8")
        _git("add", ".gitignore", "index.js")
        _git("commit", "-m", "init")
        if dirty:
            (repo / "index.js").write_text("console.log('dirty');\n", encoding="utf-8")

    def test_scan_sizing_active_process_lock_and_level2_dev_artifacts_guard(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            local_app = root / "AppDataLocal"
            temp_dir = root / "WinTemp"
            dev_root = root / "DevRoot"

            # Tier 1: Stremio & Nuvio caches
            stremio_cache = local_app / "stremio-server" / "stremio-cache"
            stremio_cache.mkdir(parents=True)
            stremio_blob = stremio_cache / "chunk1.bin"
            stremio_blob.write_bytes(b"s" * 2_000_000)

            nuvio_cache = local_app / "Nuvio"
            nuvio_cache.mkdir(parents=True)
            nuvio_blob = nuvio_cache / "poster.cache"
            nuvio_blob.write_bytes(b"n" * 1_000_000)

            # Tier 2: Temp >24h old vs recent file
            temp_dir.mkdir(parents=True)
            old_tmp = temp_dir / "old.tmp"
            old_tmp.write_bytes(b"o" * 500_000)
            old_ts = time.time() - (48 * 3600)
            os.utime(old_tmp, (old_ts, old_ts))

            fresh_tmp = temp_dir / "fresh.tmp"
            fresh_tmp.write_bytes(b"f" * 900_000)

            # Tier 3: Old clean project (eligible) vs dirty project (excluded)
            old_clean_proj = dev_root / "old-clean-app"
            self._init_git_repo(old_clean_proj, dirty=False)
            (old_clean_proj / "node_modules").mkdir()
            (old_clean_proj / "node_modules" / "pkg.bin").write_bytes(b"d" * 1_500_000)
            stale_ts = time.time() - (45 * 86400)
            os.utime(old_clean_proj / ".gitignore", (stale_ts, stale_ts))
            os.utime(old_clean_proj / "index.js", (stale_ts, stale_ts))
            os.utime(old_clean_proj, (stale_ts, stale_ts))

            dirty_proj = dev_root / "dirty-app"
            self._init_git_repo(dirty_proj, dirty=True)
            (dirty_proj / "node_modules").mkdir()
            (dirty_proj / "node_modules" / "pkg.bin").write_bytes(b"x" * 1_200_000)
            os.utime(dirty_proj / ".gitignore", (stale_ts, stale_ts))
            os.utime(dirty_proj / "index.js", (stale_ts, stale_ts))
            os.utime(dirty_proj, (stale_ts, stale_ts))

            db = _InMemoryDb()
            bus = _RecordingEventBus()
            running_procs: list[str] = ["stremio-runtime.exe"]

            env_patch = {
                "LOCALAPPDATA": str(local_app),
                "APPDATA": "",
                "TEMP": str(temp_dir),
            }
            fake_settings = types.SimpleNamespace(scan_roots=[str(dev_root)])

            with mock.patch.dict(os.environ, env_patch, clear=False):
                module = StorageGuardModule(
                    settings=fake_settings,
                    db=db,  # type: ignore[arg-type]
                    event_bus=bus,  # type: ignore[arg-type]
                    jellyfin_client=JellyfinClient(enabled=False),
                    disk_usage_provider=_fake_disk_usage(free_gb=14.5, total_gb=500.0),
                    process_names_provider=lambda: running_procs,
                    runtime_settings_provider=lambda: {
                        "lowDiskThresholdGb": 20,
                        "devInactiveDays": 30,
                        "jellyfinEnabled": False,
                    },
                )

                # 1. Dry-run scan verifies sizing, lowDiskAlert, active lock, and Tier 3 eligibility
                scan = asyncio.run(module.scan(publish=False))
                self.assertTrue(scan["lowDiskAlert"])
                self.assertEqual(scan["runningMediaApps"], ["stremio"])

                targets_by_id = {t["id"]: t for t in scan["targets"]}
                self.assertEqual(targets_by_id["stremio-local-cache"]["lockedReason"], "app_running")
                self.assertEqual(targets_by_id["stremio-local-cache"]["bytes"], 2_000_000)
                self.assertIsNone(targets_by_id["nuvio-local-cache"]["lockedReason"])
                self.assertEqual(targets_by_id["nuvio-local-cache"]["bytes"], 1_000_000)
                # Only old.tmp (500k) counted; fresh.tmp (900k) excluded by 24h filter
                self.assertEqual(targets_by_id["windows-temp-24h"]["bytes"], 500_000)
                # Clean inactive project included; dirty project excluded
                self.assertIn("devart-old-clean-app-node_modules", targets_by_id)
                self.assertNotIn("devart-dirty-app-node_modules", targets_by_id)

                # 2. Level 1 clean skips Stremio (app_running) and cleans Nuvio + old Temp only
                report = asyncio.run(
                    module.clean(
                        categories=["media_caches", "safe_temps"],
                        confirm_dev_artifacts=False,
                    )
                )
                self.assertTrue(report["ok"])
                stremio_res = next(r for r in report["results"] if r["id"] == "stremio-local-cache")
                self.assertEqual(stremio_res["skipped"], "app_running")
                self.assertTrue(stremio_blob.exists())
                self.assertFalse(nuvio_blob.exists())
                self.assertFalse(old_tmp.exists())
                self.assertTrue(fresh_tmp.exists())
                # WebSocket storage_updated event emitted
                self.assertTrue(any(ev == "storage_updated" for ev, _ in bus.events))

                # 3. Level 2 guard blocks dev_artifacts without confirm_dev_artifacts=True
                with self.assertRaises(PermissionError):
                    asyncio.run(
                        module.clean(
                            categories=["dev_artifacts"],
                            confirm_dev_artifacts=False,
                        )
                    )
                self.assertTrue((old_clean_proj / "node_modules" / "pkg.bin").exists())

                # With explicit Level 2 confirmation, dev_artifacts cleans cleanly
                dev_report = asyncio.run(
                    module.clean(
                        categories=["dev_artifacts"],
                        confirm_dev_artifacts=True,
                    )
                )
                self.assertEqual(dev_report["freedBytes"], 1_500_000)
                self.assertFalse((old_clean_proj / "node_modules" / "pkg.bin").exists())

                # 4. Custom target rejects dangerous paths and persists safe custom paths
                with self.assertRaises(PermissionError):
                    asyncio.run(
                        module.add_custom_target(
                            label="Windows",
                            path="C:\\Windows",
                            tier="safe_temps",
                        )
                    )

                custom_dir = root / "CustomShaderCache"
                custom_dir.mkdir()
                (custom_dir / "shader.bin").write_bytes(b"c" * 256_000)
                after_add = asyncio.run(
                    module.add_custom_target(
                        label="Shaders",
                        path=str(custom_dir),
                        tier="safe_temps",
                    )
                )
                custom_item = next(t for t in after_add["targets"] if t["custom"])
                self.assertEqual(custom_item["label"], "Shaders")
                self.assertEqual(custom_item["bytes"], 256_000)

                after_del = asyncio.run(module.delete_custom_target(custom_item["id"]))
                self.assertFalse(any(t["id"] == custom_item["id"] for t in after_del["targets"]))

    def test_permissions_escalation_and_mcp_tools(self) -> None:
        guard = PermissionGuard(
            settings=types.SimpleNamespace(approval_timeout_seconds=60),  # type: ignore[arg-type]
            event_bus=_RecordingEventBus(),  # type: ignore[arg-type]
        )
        self.assertEqual(
            guard.classify_action("scan_storage", {})[0],
            PermissionLevel.READ_ONLY,
        )
        self.assertEqual(
            guard.classify_action("clean_storage", {"categories": ["media_caches", "safe_temps"]})[0],
            PermissionLevel.AUTONOMOUS_REVERSIBLE,
        )
        self.assertEqual(
            guard.classify_action("clean_storage", {"categories": ["dev_artifacts"]})[0],
            PermissionLevel.EXPLICIT_APPROVAL,
        )
        self.assertEqual(
            guard.classify_action("clean_storage", {"target_ids": ["devart-foo-node_modules"]})[0],
            PermissionLevel.EXPLICIT_APPROVAL,
        )

        # Verify MCP toolkit scan_storage() & clean_safe_caches()
        calls: list[tuple[str, dict[str, Any]]] = []

        class _FakeBus:
            async def execute(self, action: str, params: dict[str, Any], actor: str = "agent") -> Any:
                calls.append((action, params))
                if action == "scan_storage":
                    return {
                        "disk": {"freeGb": 18.2},
                        "reclaimableMbByCategory": {
                            "media_caches": 1200.0,
                            "safe_temps": 450.5,
                            "dev_artifacts": 800.0,
                        },
                        "jellyfin": {"activeStreams": 1},
                    }
                if action == "clean_storage":
                    return {
                        "ok": True,
                        "freedMb": 1650.5,
                        "deletedCount": 42,
                        "skippedCount": 0,
                        "jellyfin": {"ok": True, "triggeredTasks": ["Clean Cache Directory"]},
                    }
                raise AssertionError(f"Unexpected action: {action}")

        toolkit = NodeDeckMcpToolkit(command_bus=_FakeBus())  # type: ignore[arg-type]
        scan_out = asyncio.run(toolkit.scan_storage())
        self.assertEqual(scan_out["freeGb"], 18.2)
        self.assertEqual(scan_out["jellyfinActiveStreams"], 1)
        self.assertEqual(scan_out["reclaimableMbByCategory"]["media_caches"], 1200.0)

        # MCP clean_safe_caches MUST refuse dev_artifacts with structured denial
        denied_out = asyncio.run(toolkit.clean_safe_caches(categories=["dev_artifacts"]))
        self.assertFalse(denied_out["ok"])
        self.assertTrue(denied_out["denied"])
        self.assertIn("Nivel 2", denied_out["reason"])

        clean_out = asyncio.run(toolkit.clean_safe_caches(categories=["media_caches", "safe_temps"]))
        self.assertTrue(clean_out["ok"])
        self.assertEqual(clean_out["freedMb"], 1650.5)
        self.assertEqual(calls[-1][0], "clean_storage")
        self.assertEqual(calls[-1][1]["confirm_dev_artifacts"], False)

    def test_detect_running_media_apps_matches_exact_process_names(self) -> None:
        self.assertEqual(
            detect_running_media_apps(["explorer.exe", "Stremio-Runtime.exe", "Nuvio.exe"]),
            {"stremio", "nuvio"},
        )
        self.assertEqual(detect_running_media_apps(["code.exe", "python.exe"]), set())


if __name__ == "__main__":
    unittest.main()
