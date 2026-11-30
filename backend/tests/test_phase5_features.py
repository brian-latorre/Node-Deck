from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import threading
import time
import types
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))


def _ensure_optional_stubs() -> None:
    """
    Allows pure-logic unit tests to run in minimal stdlib-only CI/sandbox environments
    where optional runtime dependencies (psutil/watchdog/pydantic/aiosqlite) are not installed,
    while using real installed packages automatically on Windows dev/prod machines.
    """
    if "psutil" not in sys.modules:
        try:
            import psutil  # noqa: F401
        except ImportError:
            psutil_stub = types.ModuleType("psutil")
            psutil_stub.Error = Exception
            psutil_stub.NoSuchProcess = Exception
            psutil_stub.AccessDenied = Exception
            psutil_stub.TimeoutExpired = Exception
            psutil_stub.CONN_LISTEN = "LISTEN"
            psutil_stub.process_iter = lambda *a, **k: []
            psutil_stub.net_connections = lambda *a, **k: []
            sys.modules["psutil"] = psutil_stub

    if "watchdog" not in sys.modules:
        try:
            import watchdog  # noqa: F401
        except ImportError:
            wd = types.ModuleType("watchdog")
            wd_events = types.ModuleType("watchdog.events")
            wd_observers = types.ModuleType("watchdog.observers")

            class _FileSystemEvent:
                is_directory = False
                src_path = ""

            class _FileSystemEventHandler:
                pass

            class _Observer:
                daemon = True

                def schedule(self, *args, **kwargs):
                    return None

                def start(self):
                    return None

                def stop(self):
                    return None

                def join(self, timeout=None):
                    return None

            wd_events.FileSystemEvent = _FileSystemEvent
            wd_events.FileSystemEventHandler = _FileSystemEventHandler
            wd_observers.Observer = _Observer
            sys.modules["watchdog"] = wd
            sys.modules["watchdog.events"] = wd_events
            sys.modules["watchdog.observers"] = wd_observers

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


_ensure_optional_stubs()

from app.desktop.window import (  # noqa: E402
    DesktopWindowController,
    HTBOTTOM,
    HTBOTTOMLEFT,
    HTBOTTOMRIGHT,
    HTCLIENT,
    HTLEFT,
    HTRIGHT,
    HTTOP,
    HTTOPLEFT,
    HTTOPRIGHT,
    compute_nchittest_region,
)
from app.modules.agents_watcher import (  # noqa: E402
    compute_active_agents_count,
    group_detected_processes,
    should_ignore_watch_path,
)
from app.modules.ideas import (  # noqa: E402
    FORBIDDEN_INTERNAL_TAGS,
    classify_idea_zero_token,
)
from app.modules.scanner import (  # noqa: E402
    ProjectScanner,
    build_project_context_markdown,
)
from app.modules.services import classify_listening_connection  # noqa: E402


class TestPhase5AgentsGroupingAndWatcher(unittest.TestCase):
    def test_electron_subprocesses_grouped_into_single_host_node(self) -> None:
        raw = [
            {
                "id": f"proc-{1000 + i}",
                "name": "Antigravity",
                "hostKey": "antigravity",
                "isElectronHelper": i > 0,
                "role": "Host IA",
                "model": "HOST",
                "kind": "host",
                "pid": 1000 + i,
                "ramMb": 50 + i * 2,
                "cpuPercent": 0.4,
                "elapsedSeconds": 120 + i,
                "currentTarget": "antigravity.exe" if i == 0 else "antigravity.exe --type=renderer",
            }
            for i in range(12)
        ]

        grouped = group_detected_processes(raw)
        self.assertEqual(len(grouped), 1)
        host = grouped[0]
        self.assertEqual(host["kind"], "host")
        self.assertEqual(host["subprocessCount"], 12)
        self.assertEqual(host["ramMb"], sum(50 + i * 2 for i in range(12)))
        self.assertEqual(host["pid"], 1000)
        self.assertEqual(host["status"], "idle")
        self.assertEqual(compute_active_agents_count(grouped), 0)

    def test_active_agents_count_only_triggers_for_live_mcp_or_busy_host(self) -> None:
        busy_host = group_detected_processes(
            [
                {
                    "id": "proc-10",
                    "name": "Claude",
                    "hostKey": "claude",
                    "isElectronHelper": False,
                    "kind": "host",
                    "pid": 10,
                    "ramMb": 320,
                    "cpuPercent": 24.5,
                    "elapsedSeconds": 60,
                    "currentTarget": "claude.exe",
                }
            ]
        )
        self.assertEqual(busy_host[0]["status"], "running")
        self.assertEqual(compute_active_agents_count(busy_host), 1)

        with_mcp = group_detected_processes(
            [
                {
                    "id": "proc-20",
                    "name": "Antigravity",
                    "hostKey": "antigravity",
                    "isElectronHelper": False,
                    "kind": "host",
                    "pid": 20,
                    "ramMb": 200,
                    "cpuPercent": 0.5,
                    "elapsedSeconds": 100,
                    "currentTarget": "antigravity.exe",
                },
                {
                    "id": "proc-99",
                    "name": "Blender MCP",
                    "kind": "mcp",
                    "pid": 99,
                    "ramMb": 85,
                    "cpuPercent": 1.2,
                    "elapsedSeconds": 40,
                    "currentTarget": "uvx blender-mcp",
                },
            ]
        )
        self.assertEqual(len(with_mcp), 2)
        self.assertEqual(compute_active_agents_count(with_mcp), 1)

    def test_watch_path_filter_excludes_internal_db_logs_and_vcs(self) -> None:
        self.assertTrue(should_ignore_watch_path(r"C:\Dev\NodeDeck\backend\nodedeck.db"))
        self.assertTrue(should_ignore_watch_path(r"C:\Dev\NodeDeck\backend\nodedeck.db-wal"))
        self.assertTrue(should_ignore_watch_path(r"C:\Dev\NodeDeck\backend\nodedeck.db-shm"))
        self.assertTrue(should_ignore_watch_path(r"C:\Dev\NodeDeck\launcher_debug.log"))
        self.assertTrue(should_ignore_watch_path(r"C:\Dev\NodeDeck\.git\index"))
        self.assertTrue(should_ignore_watch_path(r"C:\Dev\NodeDeck\backend\__pycache__\a.pyc"))
        self.assertFalse(should_ignore_watch_path(r"C:\Dev\NodeDeck\src\App.tsx"))


class TestPhase5LiveServiceDiscovery(unittest.TestCase):
    def test_discovers_vite_and_minecraft_and_excludes_system_and_self(self) -> None:
        vite = classify_listening_connection(
            pid=4200,
            port=5173,
            proc_name="node.exe",
            cmdline=["node", "node_modules/vite/bin/vite.js", "--port", "5173"],
            ram_mb=140,
        )
        self.assertIsNotNone(vite)
        assert vite is not None
        self.assertEqual(vite["name"], "Vite Dev")
        self.assertEqual(vite["port"], 5173)
        self.assertEqual(vite["url"], "http://127.0.0.1:5173")

        mc = classify_listening_connection(
            pid=5100,
            port=25565,
            proc_name="javaw.exe",
            cmdline=["javaw", "-Xmx4G", "-jar", "fabric-server-launch.jar"],
            ram_mb=2400,
        )
        self.assertIsNotNone(mc)
        assert mc is not None
        self.assertEqual(mc["name"], "Minecraft / Java")
        self.assertIsNone(mc["url"])

        # Must exclude NodeDeck port 8765, PID <= 4, svchost.exe, and run_desktop.py
        self.assertIsNone(
            classify_listening_connection(
                pid=9000, port=8765, proc_name="python.exe", cmdline=["python", "-m", "uvicorn"], ram_mb=80
            )
        )
        self.assertIsNone(
            classify_listening_connection(
                pid=4, port=80, proc_name="System", cmdline=[], ram_mb=1
            )
        )
        self.assertIsNone(
            classify_listening_connection(
                pid=800, port=5040, proc_name="svchost.exe", cmdline=["svchost.exe"], ram_mb=20
            )
        )
        self.assertIsNone(
            classify_listening_connection(
                pid=9100,
                port=8766,
                proc_name="python.exe",
                cmdline=["python", "backend/run_desktop.py"],
                ram_mb=95,
            )
        )


class TestPhase5StrictIdeaRouting(unittest.TestCase):
    def test_unmatched_idea_never_gets_lote_or_web_fallback(self) -> None:
        self.assertIn("lote", FORBIDDEN_INTERNAL_TAGS)
        clean, tags, target, _ = classify_idea_zero_token(
            "Probar Jellyfin con Stremio y Nuvio",
            {"nodedeck": "NodeDeck", "packwiz-smp": "packwiz-smp"},
        )
        self.assertEqual(clean, "Probar Jellyfin con Stremio y Nuvio")
        self.assertEqual(tags, ["inbox"])
        self.assertEqual(target, "inbox.md")
        self.assertNotIn("lote", tags)
        self.assertNotIn("web", tags)

    def test_explicit_hashtags_and_whole_word_project_match(self) -> None:
        clean, tags, target, _ = classify_idea_zero_token(
            "#media Probar Jellyfin con Stremio", {}
        )
        self.assertEqual(clean, "Probar Jellyfin con Stremio")
        self.assertEqual(tags, ["media"])
        self.assertEqual(target, "media.md")

        _, proj_tags, proj_target, _ = classify_idea_zero_token(
            "Revisar rendimiento de Stremio hoy",
            {"stremio": "Stremio"},
        )
        self.assertEqual(proj_tags, ["stremio"])
        self.assertEqual(proj_target, "stremio.md")


class TestPhase5ContextAndGitCheckpoint(unittest.TestCase):
    def test_project_context_excludes_noise_and_limits_tree_depth(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "demo-proj"
            (root / "src" / "nested" / "too_deep").mkdir(parents=True)
            (root / "src" / "App.tsx").write_text("export default 1;\n", encoding="utf-8")
            (root / "src" / "nested" / "too_deep" / "secret.ts").write_text("x", encoding="utf-8")
            (root / "node_modules" / "pkg").mkdir(parents=True)
            (root / "node_modules" / "pkg" / "index.js").write_text("x", encoding="utf-8")
            (root / ".venv" / "bin").mkdir(parents=True)
            (root / "package.json").write_text(
                json.dumps({"scripts": {"dev": "vite", "build": "vite build"}}),
                encoding="utf-8",
            )

            md = build_project_context_markdown(root, project_name="demo-proj", git_branch="main")
            self.assertIn("# Proyecto: demo-proj", md)
            self.assertIn("src/", md)
            self.assertIn("  App.tsx", md)
            self.assertIn("  nested/", md)
            self.assertNotIn("too_deep", md)
            self.assertNotIn("node_modules", md)
            self.assertNotIn(".venv", md)
            self.assertIn("`npm run dev`: `vite`", md)

    def test_create_git_checkpoint_stashes_and_preserves_working_tree(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp) / "sample-repo"
            repo.mkdir()

            def _git(*args: str) -> subprocess.CompletedProcess[str]:
                return subprocess.run(
                    ["git", *args],
                    cwd=str(repo),
                    capture_output=True,
                    text=True,
                    check=True,
                )

            _git("init")
            _git("config", "user.email", "test@nodedeck.local")
            _git("config", "user.name", "NodeDeck Test")
            (repo / "README.md").write_text("v1\n", encoding="utf-8")
            _git("add", "README.md")
            _git("commit", "-m", "init")

            # Introduce dirty tracked modification + untracked file
            (repo / "README.md").write_text("v2-wip\n", encoding="utf-8")
            (repo / "notes.txt").write_text("draft\n", encoding="utf-8")

            scanner = ProjectScanner.__new__(ProjectScanner)
            scanner.settings = types.SimpleNamespace(is_path_within_scan_roots=lambda _p: True)
            scanner._projects = [
                {
                    "id": "proj-dev-sample-repo",
                    "name": "sample-repo",
                    "fullPath": str(repo),
                    "gitBranch": "main",
                }
            ]

            result = scanner.create_git_checkpoint("proj-dev-sample-repo")
            self.assertTrue(result["ok"], result)
            self.assertTrue(result["created"])
            self.assertIsNotNone(result["label"])
            assert result["label"] is not None
            self.assertTrue(result["label"].startswith("nodedeck-checkpoint-"))

            # Stash entry must exist AND working tree changes must still be intact
            stash_list = _git("stash", "list").stdout
            self.assertIn(result["label"], stash_list)
            self.assertEqual((repo / "README.md").read_text(encoding="utf-8"), "v2-wip\n")
            self.assertEqual((repo / "notes.txt").read_text(encoding="utf-8"), "draft\n")


class TestPhase5Win32SnapHitTestAndDebouncedBounds(unittest.TestCase):
    def test_nchittest_covers_all_8_edges_corners_and_client_area(self) -> None:
        rect = (100, 100, 1100, 900)
        self.assertEqual(compute_nchittest_region(101, 101, *rect), HTTOPLEFT)
        self.assertEqual(compute_nchittest_region(1099, 101, *rect), HTTOPRIGHT)
        self.assertEqual(compute_nchittest_region(101, 899, *rect), HTBOTTOMLEFT)
        self.assertEqual(compute_nchittest_region(1099, 899, *rect), HTBOTTOMRIGHT)
        self.assertEqual(compute_nchittest_region(102, 500, *rect), HTLEFT)
        self.assertEqual(compute_nchittest_region(1098, 500, *rect), HTRIGHT)
        self.assertEqual(compute_nchittest_region(500, 102, *rect), HTTOP)
        self.assertEqual(compute_nchittest_region(500, 898, *rect), HTBOTTOM)
        self.assertEqual(compute_nchittest_region(500, 500, *rect), HTCLIENT)
        # Maximized windows always return HTCLIENT on edges
        self.assertEqual(
            compute_nchittest_region(101, 101, *rect, is_maximized=True),
            HTCLIENT,
        )

    def test_debounced_record_user_bounds_coalesces_rapid_moves(self) -> None:
        saved: list[tuple[int, int, int, int]] = []
        done = threading.Event()

        def _on_save(x: int, y: int, w: int, h: int) -> None:
            saved.append((x, y, w, h))
            done.set()

        controller = DesktopWindowController(
            url="http://127.0.0.1:8765",
            on_bounds_changed=_on_save,
            bounds_debounce_seconds=0.05,
        )
        controller.record_user_bounds(10, 10, 1000, 800)
        controller.record_user_bounds(20, 30, 1040, 860)
        controller.record_user_bounds(40, 50, 1080, 920)
        self.assertTrue(done.wait(timeout=1.0))
        time.sleep(0.08)
        self.assertEqual(saved, [(40, 50, 1080, 920)])
        controller.destroy()


if __name__ == "__main__":
    unittest.main()
