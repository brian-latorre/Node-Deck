from __future__ import annotations

import importlib.util
import os
from pathlib import Path
import socket
import sys
import tempfile
import threading
import types
import unittest
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


def _load_run_desktop_module() -> types.ModuleType:
    spec = importlib.util.spec_from_file_location(
        "nodedeck_run_desktop_under_test",
        BACKEND_DIR / "run_desktop.py",
    )
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class TestLauncherBootDiagnostics(unittest.TestCase):
    def setUp(self) -> None:
        self.mod = _load_run_desktop_module()
        self.tmp = tempfile.TemporaryDirectory()
        self.log_path = Path(self.tmp.name) / "launcher_debug.log"

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_none_stdout_stderr_redirection_prevents_isatty_attribute_error(self) -> None:
        orig_stdout, orig_stderr = sys.stdout, sys.stderr
        diag = None
        try:
            sys.stdout = None  # type: ignore[assignment]
            sys.stderr = None  # type: ignore[assignment]

            diag = self.mod.configure_early_boot_diagnostics(
                self.log_path,
                install_hooks=True,
            )

            self.assertIsNotNone(sys.stdout)
            self.assertIsNotNone(sys.stderr)
            self.assertFalse(sys.stdout.isatty())
            self.assertFalse(sys.stderr.isatty())

            print("stdout-check-under-pythonw", flush=True)
            sys.stderr.write("stderr-check-under-pythonw\n")
            sys.stderr.flush()

            self.mod.log_boot_milestone_1(diag, dist_index_path=Path(self.tmp.name) / "dist" / "index.html")
        finally:
            if diag is not None:
                diag.close(restore_hooks=True)
            sys.stdout, sys.stderr = orig_stdout, orig_stderr

        content = self.log_path.read_text(encoding="utf-8")
        self.assertIn("stdout-check-under-pythonw", content)
        self.assertIn("stderr-check-under-pythonw", content)
        self.assertIn("[BOOT 1/6]", content)
        self.assertIn("dist_index=", content)
        self.assertIn("exists=False", content)

    def test_sys_and_threading_excepthooks_write_tracebacks(self) -> None:
        diag = self.mod.configure_early_boot_diagnostics(self.log_path, install_hooks=True)
        try:
            try:
                raise ValueError("main-thread-boom")
            except ValueError:
                exc_type, exc_val, exc_tb = sys.exc_info()
                diag._handle_sys_exception(exc_type, exc_val, exc_tb)

            def _worker() -> None:
                raise RuntimeError("background-thread-boom")

            t = threading.Thread(target=_worker, name="DiagWorkerThread")
            t.start()
            t.join(timeout=3.0)
        finally:
            diag.close(restore_hooks=True)

        content = self.log_path.read_text(encoding="utf-8")
        self.assertIn("ValueError: main-thread-boom", content)
        self.assertIn("RuntimeError: background-thread-boom", content)
        self.assertIn("DiagWorkerThread", content)

    def test_inspect_port_availability_detects_occupied_port(self) -> None:
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.bind(("127.0.0.1", 0))
        sock.listen(1)
        port = sock.getsockname()[1]
        try:
            occupied = self.mod.inspect_port_availability("127.0.0.1", port)
            self.assertFalse(occupied["available"])
        finally:
            sock.close()

        free = self.mod.inspect_port_availability("127.0.0.1", port)
        self.assertTrue(free["available"])

    def test_single_instance_guard_pid_sidecar(self) -> None:
        from app.desktop.single_instance import SingleInstanceGuard

        lock_file = Path(self.tmp.name) / "diag_test.lock"
        g1 = SingleInstanceGuard(mutex_name="Local\\NodeDeck_DiagTest_v1", lock_file=lock_file)
        g2 = SingleInstanceGuard(mutex_name="Local\\NodeDeck_DiagTest_v1", lock_file=lock_file)
        try:
            self.assertTrue(g1.acquire())
            self.assertFalse(g2.acquire())
            self.assertEqual(g2.read_existing_pid(), os.getpid())
        finally:
            g2.release()
            g1.release()

    def test_full_boot_milestones_1_through_6_and_prewindow_crash_dialog(self) -> None:
        # Build lightweight stub modules so main() runs end-to-end without real uvicorn/webview
        class _FakeMonitor:
            left = 0
            top = 0
            width = 1080
            height = 1920
            dpi_x = 96
            scale_factor = 1.0
            is_primary = True

        class _FakeDock:
            x = 0
            y = 0
            width = 1080
            height = 960
            strategy = "left-portrait-top-half"

        class _FakeRuntime:
            class runtime_settings:
                @staticmethod
                async def load_window_bounds():
                    return None

                @staticmethod
                async def save_window_bounds(*_args):
                    return None

            @staticmethod
            def set_window_focus_callback(_cb):
                return None

        class _FakeApp:
            class state:
                serving_static_dist = True
                runtime = _FakeRuntime()

        class _FakeEvent:
            def __iadd__(self, _fn):
                return self

        class _FakeWindow:
            x = 0
            y = 0
            width = 1080
            height = 960

            class events:
                closing = _FakeEvent()
                moved = _FakeEvent()
                resized = _FakeEvent()

        class _FakeController:
            def __init__(self, **_kwargs):
                pass

            def compute_current_dock(self):
                return _FakeDock()

            def set_initial_normal_bounds(self, *_args):
                pass

            def attach_window(self, _win):
                pass

            def configure_native_frame(self):
                return True

            def toggle_visibility(self):
                pass

            def redock_top_vertical(self):
                pass

            def show_and_focus(self):
                pass

            def hide_to_tray(self):
                pass

            def record_user_bounds(self, *_args):
                pass

            def destroy(self):
                pass

        class _FakeTray:
            def __init__(self, **_kwargs):
                pass

            def start(self):
                return True

            def stop(self):
                pass

        class _FakeHotkey:
            def __init__(self, **_kwargs):
                pass

            def start(self):
                return True

            def stop(self):
                pass

        class _FakeGuard:
            mutex_name = r"Global\NodeDeck_Test_v1"

            def acquire(self):
                return True

            def read_existing_pid(self):
                return None

            def release(self):
                pass

        class _FakeSettings:
            host = "127.0.0.1"
            port = 18765

            def resolve_dist_dir(self):
                return Path(self.tmp_dir) if hasattr(self, "tmp_dir") else REPO_ROOT / "dist"

        class _FakeUvicornThread:
            def __init__(self, *_args, **_kwargs):
                self.loop = None
                self.startup_error = None

            def start(self):
                pass

            def stop(self, timeout=10.0):
                pass

        fake_webview = types.ModuleType("webview")
        fake_webview.create_window = lambda **_kwargs: _FakeWindow()  # type: ignore[attr-defined]
        fake_webview.start = lambda func=None, **_kwargs: func() if func else None  # type: ignore[attr-defined]

        stub_modules: dict[str, types.ModuleType] = {}

        def _make_mod(name: str, attrs: dict[str, object]) -> None:
            m = types.ModuleType(name)
            for k, v in attrs.items():
                setattr(m, k, v)
            stub_modules[name] = m

        _make_mod("app.config", {"Settings": _FakeSettings})
        _make_mod("app.core.logging_config", {"configure_logging": lambda console=False: self.log_path})
        _make_mod("app.desktop.hotkey", {"GlobalHotkeyListener": _FakeHotkey})
        _make_mod(
            "app.desktop.monitors",
            {
                "MIN_WINDOW_HEIGHT": 520,
                "MIN_WINDOW_WIDTH": 640,
                "clamp_window_rect": lambda x, y, w, h, _m: (x, y, w, h),
                "enable_per_monitor_dpi_awareness": lambda: True,
                "enumerate_work_areas": lambda: [_FakeMonitor()],
            },
        )
        _make_mod(
            "app.desktop.single_instance",
            {
                "SingleInstanceGuard": _FakeGuard,
                "signal_existing_instance": lambda **_kwargs: True,
            },
        )
        _make_mod("app.desktop.tray", {"NodeDeckTray": _FakeTray})
        _make_mod(
            "app.desktop.window",
            {
                "DesktopWindowController": _FakeController,
                "WindowBridgeApi": lambda ctrl: ctrl,
                "resolve_webview2_storage_dir": lambda: Path(self.tmp.name) / "wv2",
            },
        )
        _make_mod("app.main", {"create_app": lambda **_kwargs: _FakeApp()})
        stub_modules["webview"] = fake_webview

        diag = self.mod.configure_early_boot_diagnostics(self.log_path, install_hooks=False)
        dialogs: list[tuple[str, str]] = []

        try:
            with mock.patch.dict(sys.modules, stub_modules), mock.patch.object(
                self.mod, "_UvicornThread", _FakeUvicornThread
            ), mock.patch.object(
                self.mod, "_wait_for_health", return_value=(True, None)
            ), mock.patch.object(
                self.mod,
                "inspect_port_availability",
                return_value={"available": True, "pid": None, "processName": None, "error": None},
            ):
                rc = self.mod.main(
                    diag=diag,
                    error_dialog_fn=lambda msg, title: dialogs.append((msg, title)) or True,
                )
        finally:
            diag.close()

        self.assertEqual(rc, 0)
        self.assertEqual(dialogs, [])
        content = self.log_path.read_text(encoding="utf-8")
        for idx in range(1, 7):
            self.assertIn(f"[BOOT {idx}/6]", content)

        # Now verify a pre-window failure logs [FATAL] and calls the native error dialog
        crash_log = Path(self.tmp.name) / "crash_debug.log"
        diag_crash = self.mod.configure_early_boot_diagnostics(crash_log, install_hooks=False)
        crash_dialogs: list[tuple[str, str]] = []
        try:
            with mock.patch.dict(sys.modules, stub_modules), mock.patch.object(
                self.mod,
                "inspect_port_availability",
                return_value={
                    "available": False,
                    "pid": 4242,
                    "processName": "python.exe",
                    "error": "Address already in use",
                },
            ):
                rc_crash = self.mod.main(
                    diag=diag_crash,
                    error_dialog_fn=lambda msg, title: crash_dialogs.append((msg, title)) or True,
                )
        finally:
            diag_crash.close()

        self.assertEqual(rc_crash, 1)
        self.assertEqual(len(crash_dialogs), 1)
        self.assertIn("launcher_debug.log", crash_dialogs[0][0])
        crash_content = crash_log.read_text(encoding="utf-8")
        self.assertIn("[BOOT 3/6]", crash_content)
        self.assertIn("occupying_pid=4242", crash_content)
        self.assertIn("[FATAL]", crash_content)

    def test_vbs_launcher_and_gitignore_contracts(self) -> None:
        vbs_text = (REPO_ROOT / "scripts" / "launch_nodedeck.vbs").read_text(encoding="utf-8")
        self.assertIn("launcher_debug.log", vbs_text)
        self.assertIn(r"backend\.venv\Scripts\python.exe", vbs_text)
        self.assertIn(r"backend\.venv\Scripts\pythonw.exe", vbs_text)
        self.assertIn(r"backend\run_desktop.py", vbs_text)
        self.assertIn(r"dist\index.html", vbs_text)
        self.assertIn("cmd.exe /c", vbs_text)
        self.assertIn("2>&1", vbs_text)
        self.assertIn("shell.Run cmd, 0, False", vbs_text)
        self.assertIn("MsgBox", vbs_text)
        # Ensure we never silently fall back to global pythonw.exe
        self.assertNotIn('pythonwExe = "pythonw.exe"', vbs_text)

        gitignore_lines = [
            line.strip()
            for line in (REPO_ROOT / ".gitignore").read_text(encoding="utf-8").splitlines()
        ]
        self.assertIn("launcher_debug.log", gitignore_lines)


if __name__ == "__main__":
    unittest.main()
