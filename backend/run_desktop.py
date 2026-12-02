from __future__ import annotations

import asyncio
import ctypes
from datetime import datetime
import faulthandler
import io
import logging
import os
from pathlib import Path
import socket
import sys
import threading
import time
import traceback
from typing import Any, Callable, Optional, TextIO
import urllib.error
import urllib.request

# ---------------------------------------------------------------------------
# EARLY BOOTSTRAP (runs BEFORE importing app, fastapi, uvicorn, or webview)
# ---------------------------------------------------------------------------
BACKEND_DIR = Path(__file__).resolve().parent
REPO_ROOT = BACKEND_DIR.parent
DEFAULT_LAUNCHER_LOG_PATH = REPO_ROOT / "launcher_debug.log"

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


def _timestamp() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S.%f")[:-3]


def _stream_targets_file(stream: Optional[TextIO], target_path: Path) -> bool:
    """Returns True if `stream` is already writing directly to `target_path`."""
    if stream is None:
        return False
    try:
        fd = stream.fileno()
        if not target_path.exists():
            return False
        st_fd = os.fstat(fd)
        st_path = os.stat(target_path)
        return os.path.samestat(st_fd, st_path)
    except (AttributeError, OSError, io.UnsupportedOperation, ValueError):
        return False


class BootDiagnostics:
    """Manages pythonw stdout/stderr redirection, faulthandler, excepthooks, and flushed boot logs."""

    def __init__(self, log_path: Path) -> None:
        self.log_path = log_path
        self._log_fp: Optional[TextIO] = None
        self._lock = threading.Lock()
        self._redirected_stdout = False
        self._redirected_stderr = False
        self._prev_excepthook = sys.excepthook
        self._prev_threading_excepthook = getattr(threading, "excepthook", None)
        self._faulthandler_enabled = False

    def activate(self, *, install_hooks: bool = True) -> "BootDiagnostics":
        self.log_path.parent.mkdir(parents=True, exist_ok=True)
        # Open append line-buffered UTF-8 handle for defense-in-depth logging & faulthandler;
        # fall back cleanly if an external viewer or stale shell holds launcher_debug.log locked.
        try:
            self._log_fp = open(self.log_path, "a", encoding="utf-8", buffering=1)
        except OSError:
            fallback_path = self.log_path.with_name("launcher_debug_fallback.log")
            self.log_path = fallback_path
            self._log_fp = open(self.log_path, "a", encoding="utf-8", buffering=1)

        # Defense-in-depth for pythonw.exe where sys.stdout / sys.stderr are None
        if sys.stdout is None:
            sys.stdout = self._log_fp
            self._redirected_stdout = True
        if sys.stderr is None:
            sys.stderr = self._log_fp
            self._redirected_stderr = True

        # Enable C-level crash / segfault / deadlock dumps into launcher_debug.log
        try:
            faulthandler.enable(file=self._log_fp, all_threads=True)
            self._faulthandler_enabled = True
        except (OSError, io.UnsupportedOperation, ValueError):
            self._faulthandler_enabled = False

        if install_hooks:
            self._prev_excepthook = sys.excepthook
            sys.excepthook = self._handle_sys_exception
            if hasattr(threading, "excepthook"):
                self._prev_threading_excepthook = threading.excepthook
                threading.excepthook = self._handle_thread_exception

        return self

    def log(self, message: str) -> str:
        line = f"[{_timestamp()}] {message}"
        with self._lock:
            stdout_is_same = _stream_targets_file(sys.stdout, self.log_path)
            if self._log_fp is not None and not self._log_fp.closed:
                try:
                    self._log_fp.write(line + "\n")
                    self._log_fp.flush()
                except OSError:
                    pass
            # Also echo to console stdout only if it is NOT already the exact same log file
            if (
                sys.stdout is not None
                and sys.stdout is not self._log_fp
                and not stdout_is_same
            ):
                try:
                    sys.stdout.write(line + "\n")
                    sys.stdout.flush()
                except OSError:
                    pass
        return line

    def log_traceback(self, context: str, exc_info: Optional[tuple[Any, Any, Any]] = None) -> None:
        if exc_info is not None:
            formatted = "".join(traceback.format_exception(*exc_info)).rstrip()
        else:
            formatted = traceback.format_exc().rstrip()
        self.log(f"[FATAL] {context}\n{formatted}")

    def _handle_sys_exception(
        self,
        exc_type: type[BaseException],
        exc_value: BaseException,
        exc_tb: Any,
    ) -> None:
        self.log_traceback("Uncaught main-thread exception", (exc_type, exc_value, exc_tb))
        if self._prev_excepthook is not None and self._prev_excepthook is not self._handle_sys_exception:
            try:
                self._prev_excepthook(exc_type, exc_value, exc_tb)
            except Exception:
                pass

    def _handle_thread_exception(self, args: Any) -> None:
        thread_name = getattr(getattr(args, "thread", None), "name", "unknown")
        self.log_traceback(
            f"Uncaught exception in thread '{thread_name}'",
            (args.exc_type, args.exc_value, args.exc_traceback),
        )
        if (
            self._prev_threading_excepthook is not None
            and self._prev_threading_excepthook is not self._handle_thread_exception
        ):
            try:
                self._prev_threading_excepthook(args)
            except Exception:
                pass

    def close(self, *, restore_hooks: bool = False) -> None:
        if restore_hooks:
            sys.excepthook = self._prev_excepthook
            if hasattr(threading, "excepthook") and self._prev_threading_excepthook is not None:
                threading.excepthook = self._prev_threading_excepthook
        if self._faulthandler_enabled:
            try:
                faulthandler.disable()
            except Exception:
                pass
            self._faulthandler_enabled = False
        if self._redirected_stdout and sys.stdout is self._log_fp:
            sys.stdout = None
        if self._redirected_stderr and sys.stderr is self._log_fp:
            sys.stderr = None
        if self._log_fp is not None and not self._log_fp.closed:
            try:
                self._log_fp.flush()
                self._log_fp.close()
            except OSError:
                pass


def configure_early_boot_diagnostics(
    log_path: Optional[Path] = None,
    *,
    install_hooks: bool = True,
) -> BootDiagnostics:
    """Initializes early boot diagnostics, None stdout/stderr redirection, faulthandler, and hooks."""
    resolved = log_path or DEFAULT_LAUNCHER_LOG_PATH
    diag = BootDiagnostics(resolved)
    return diag.activate(install_hooks=install_hooks)


# Activate immediately at import time whenever invoked directly OR under pythonw.exe (None streams)
_ACTIVE_DIAG: Optional[BootDiagnostics] = None
if __name__ == "__main__" or sys.stdout is None or sys.stderr is None:
    _ACTIVE_DIAG = configure_early_boot_diagnostics(DEFAULT_LAUNCHER_LOG_PATH)

logger = logging.getLogger("nodedeck.desktop")


def show_native_error_dialog(
    message: str = "Error al iniciar NodeDeck. Revisa launcher_debug.log en la raíz del proyecto.",
    title: str = "NodeDeck",
) -> bool:
    """Shows a native Win32 MessageBoxW error dialog when running on Windows."""
    if os.name != "nt":
        return False
    try:
        user32 = ctypes.windll.user32
        MB_OK = 0x00000000
        MB_ICONERROR = 0x00000010
        user32.MessageBoxW(0, message, title, MB_OK | MB_ICONERROR)
        return True
    except Exception:
        return False


def inspect_port_availability(host: str, port: int) -> dict[str, Any]:
    """Checks whether `host:port` can be bound; if occupied, resolves owning PID and process name."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        if os.name == "nt" and hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        sock.bind((host, port))
        return {"available": True, "pid": None, "processName": None, "error": None}
    except OSError as exc:
        owner_pid: Optional[int] = None
        owner_name: Optional[str] = None
        try:
            import psutil

            for conn in psutil.net_connections(kind="inet"):
                laddr = getattr(conn, "laddr", None)
                if laddr and getattr(laddr, "port", None) == port and conn.status in ("LISTEN", "NONE"):
                    owner_pid = conn.pid
                    if owner_pid:
                        try:
                            owner_name = psutil.Process(owner_pid).name()
                        except Exception:
                            owner_name = None
                    break
        except Exception:
            pass
        return {
            "available": False,
            "pid": owner_pid,
            "processName": owner_name,
            "error": str(exc),
        }
    finally:
        try:
            sock.close()
        except OSError:
            pass


def probe_running_nodedeck(base_url: str, timeout_seconds: float = 0.6) -> bool:
    """Returns True if an already-running NodeDeck backend answers GET /api/health on base_url."""
    health_url = f"{base_url.rstrip('/')}/api/health"
    req = urllib.request.Request(health_url, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout_seconds) as resp:
            if resp.status != 200:
                return False
            body = resp.read(2048).decode("utf-8", errors="ignore").lower()
            return "nodedeck" in body or '"status"' in body or '"ok"' in body
    except (urllib.error.URLError, TimeoutError, OSError):
        return False


def _wait_for_health(
    health_url: str,
    timeout_seconds: float = 12.0,
    server_thread: Optional["_UvicornThread"] = None,
) -> tuple[bool, Optional[str]]:
    """Polls local FastAPI /api/health until responsive, server thread crashes, or timeout expires."""
    deadline = time.monotonic() + timeout_seconds
    last_error: Optional[str] = None
    while time.monotonic() < deadline:
        if server_thread is not None and server_thread.startup_error is not None:
            return (False, f"Uvicorn crashed during startup: {server_thread.startup_error!r}")
        try:
            req = urllib.request.Request(health_url, method="GET")
            with urllib.request.urlopen(req, timeout=0.6) as resp:
                if resp.status == 200:
                    return (True, None)
                last_error = f"HTTP {resp.status}"
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            last_error = str(exc)
            time.sleep(0.15)
    return (False, f"Timed out after {timeout_seconds:.1f}s (last_error={last_error})")


class _UvicornThread:
    """Runs uvicorn.Server cleanly inside a dedicated daemon thread."""

    def __init__(self, app: object, host: str, port: int, diag: Optional[BootDiagnostics] = None) -> None:
        import uvicorn

        self._diag = diag
        config = uvicorn.Config(
            app=app,
            host=host,
            port=port,
            log_level="warning",
            access_log=False,
            loop="asyncio",
        )
        self.server = uvicorn.Server(config)
        self.loop: Optional[asyncio.AbstractEventLoop] = None
        self.startup_error: Optional[BaseException] = None
        # Prevent uvicorn from installing signal handlers on a non-main thread.
        self.server.install_signal_handlers = lambda: None  # type: ignore[method-assign]
        self._thread = threading.Thread(
            target=self._run,
            name="NodeDeckUvicornThread",
            daemon=True,
        )

    def _run(self) -> None:
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
        self.loop = loop
        try:
            loop.run_until_complete(self.server.serve())
        except BaseException as exc:
            self.startup_error = exc
            if self._diag is not None:
                self._diag.log_traceback("Uvicorn background thread exited with error")
        finally:
            loop.close()

    def start(self) -> None:
        self._thread.start()

    def stop(self, timeout: float = 10.0) -> None:
        self.server.should_exit = True
        self._thread.join(timeout=timeout)


def log_boot_milestone_1(diag: BootDiagnostics, dist_index_path: Optional[Path] = None) -> None:
    """Logs [BOOT 1/6] environment, sys.path, and dist/index.html presence."""
    resolved_dist_index = dist_index_path or (REPO_ROOT / "dist" / "index.html")
    py_ver = sys.version.replace("\n", " ")
    diag.log(
        "[BOOT 1/6] Python environment | "
        f"executable={sys.executable} | version={py_ver} | "
        f"cwd={os.getcwd()} | sys.path={sys.path[:6]} | "
        f"dist_index={resolved_dist_index} (exists={resolved_dist_index.is_file()})"
    )


def main(
    *,
    diag: Optional[BootDiagnostics] = None,
    error_dialog_fn: Callable[[str, str], bool] = show_native_error_dialog,
    argv: Optional[list[str]] = None,
) -> int:
    global _ACTIVE_DIAG

    cli_args = sys.argv[1:] if argv is None else argv
    start_in_tray = any(
        arg.strip().lower() in ("--tray", "--start-in-tray", "--minimized", "/tray")
        for arg in cli_args
    )

    owned_diag = False
    if diag is None:
        if _ACTIVE_DIAG is None:
            _ACTIVE_DIAG = configure_early_boot_diagnostics(DEFAULT_LAUNCHER_LOG_PATH)
            owned_diag = True
        diag = _ACTIVE_DIAG

    window_opened = False
    guard: Any = None
    server_thread: Optional[_UvicornThread] = None

    try:
        # [BOOT 1/6] Early Python runtime & dist check BEFORE importing app/fastapi/uvicorn/webview
        log_boot_milestone_1(diag)

        from app.config import Settings
        from app.core.logging_config import configure_logging
        from app.desktop.hotkey import GlobalHotkeyListener
        from app.desktop.monitors import (
            MIN_WINDOW_HEIGHT,
            MIN_WINDOW_WIDTH,
            clamp_window_rect,
            enable_per_monitor_dpi_awareness,
            enumerate_work_areas,
        )
        from app.desktop.single_instance import SingleInstanceGuard, signal_existing_instance
        from app.desktop.tray import NodeDeckTray, generate_nodedeck_ico
        from app.desktop.window import (
            DesktopWindowController,
            WindowBridgeApi,
            get_theme_dwm_spec,
            resolve_webview2_storage_dir,
        )
        from app.main import create_app

        cfg = Settings()

        # [BOOT 2/6] Single-instance mutex check
        guard = SingleInstanceGuard()
        lock_acquired = guard.acquire()
        if not lock_acquired:
            existing_pid = guard.read_existing_pid()
            base_url = f"http://{cfg.host}:{cfg.port}"
            focus_ok = False if start_in_tray else signal_existing_instance(base_url=base_url)
            diag.log(
                "[BOOT 2/6] Single-instance mutex | "
                f"mutex={guard.mutex_name} | acquired=False | start_in_tray={start_in_tray} | "
                f"existing_pid={existing_pid} | focus_signal_ok={focus_ok} ({base_url}/api/window/focus)"
            )
            return 0

        diag.log(
            "[BOOT 2/6] Single-instance mutex | "
            f"mutex={guard.mutex_name} | acquired=True | pid={os.getpid()} | start_in_tray={start_in_tray}"
        )

        # Configure rotating application logs (console safe even under pythonw.exe)
        has_console = (
            sys.stdout is not None
            and hasattr(sys.stdout, "isatty")
            and bool(sys.stdout.isatty())
        )
        log_path = configure_logging(console=has_console)
        logger.info("Iniciando NodeDeck Desktop (log: %s)", log_path)

        # [BOOT 3/6] Port availability check (127.0.0.1:8765)
        port_info = inspect_port_availability(cfg.host, cfg.port)
        diag.log(
            "[BOOT 3/6] Port availability | "
            f"address={cfg.host}:{cfg.port} | available={port_info['available']} | "
            f"occupying_pid={port_info['pid']} | process={port_info['processName']}"
        )
        if not port_info["available"]:
            existing_base_url = f"http://{cfg.host}:{cfg.port}"
            if probe_running_nodedeck(existing_base_url):
                focus_ok = False if start_in_tray else signal_existing_instance(base_url=existing_base_url)
                diag.log(
                    "[BOOT 3/6] Live NodeDeck already serving port | "
                    f"base_url={existing_base_url} | start_in_tray={start_in_tray} | focus_signal_ok={focus_ok}"
                )
                return 0
            raise RuntimeError(
                f"El puerto {cfg.host}:{cfg.port} ya está ocupado "
                f"(pid={port_info['pid']}, proceso={port_info['processName']}, detalle={port_info['error']})."
            )

        # Enable Per-Monitor DPI Awareness v2 before computing work areas / window size.
        dpi_ok = enable_per_monitor_dpi_awareness()

        # [BOOT 4/6] FastAPI / uvicorn background thread startup & /api/health readiness
        dist_dir = cfg.resolve_dist_dir()
        app = create_app(
            settings=cfg,
            start_watchers=True,
            dist_dir=dist_dir,
            enable_logging=False,
        )

        base_url = f"http://{cfg.host}:{cfg.port}"
        health_url = f"{base_url}/api/health"
        serving_dist = bool(getattr(app.state, "serving_static_dist", False))

        if serving_dist:
            target_url = base_url
        else:
            target_url = os.environ.get("NODEDECK_DEV_URL", "http://127.0.0.1:5173")
            logger.warning(
                "No se encontró dist/ compilado en %s. Usando URL de desarrollo %s",
                dist_dir,
                target_url,
            )

        t0 = time.monotonic()
        diag.log(
            "[BOOT 4/6] Starting FastAPI/uvicorn thread | "
            f"base_url={base_url} | target_url={target_url} | serving_static_dist={serving_dist}"
        )
        server_thread = _UvicornThread(app, host=cfg.host, port=cfg.port, diag=diag)
        server_thread.start()

        health_ok, health_err = _wait_for_health(
            health_url,
            timeout_seconds=12.0,
            server_thread=server_thread,
        )
        elapsed_ms = int((time.monotonic() - t0) * 1000)
        diag.log(
            "[BOOT 4/6] FastAPI /api/health result | "
            f"ready={health_ok} | elapsed_ms={elapsed_ms} | error={health_err}"
        )
        if not health_ok:
            raise RuntimeError(
                f"El servidor FastAPI local no respondió en {health_url}: {health_err}"
            )

        # [BOOT 5/6] Win32 monitor enumeration, DPI scale, and computed target geometry
        monitors = enumerate_work_areas()
        monitor_summary = [
            f"({m.left},{m.top},{m.width}x{m.height},dpi={m.dpi_x},scale={m.scale_factor:.2f},primary={m.is_primary})"
            for m in monitors
        ]

        runtime = app.state.runtime
        active_theme = str(runtime.runtime_settings.get_settings().get("theme") or "plum-rose")
        theme_spec = get_theme_dwm_spec(active_theme)

        def _persist_bounds(x: int, y: int, width: int, height: int) -> None:
            loop = server_thread.loop if server_thread is not None else None
            if loop is not None and not loop.is_closed():
                asyncio.run_coroutine_threadsafe(
                    runtime.runtime_settings.save_window_bounds(x, y, width, height),
                    loop,
                )

        controller = DesktopWindowController(
            url=target_url,
            on_bounds_changed=_persist_bounds,
            native_frame=True,
            initial_visible=not start_in_tray,
        )
        dock = controller.compute_current_dock()
        init_x, init_y, init_w, init_h = dock.x, dock.y, dock.width, dock.height
        restored_saved = False

        if server_thread.loop is not None and not server_thread.loop.is_closed():
            try:
                saved_fut = asyncio.run_coroutine_threadsafe(
                    runtime.runtime_settings.load_window_bounds(),
                    server_thread.loop,
                )
                saved = saved_fut.result(timeout=1.5)
                if saved is not None:
                    init_x, init_y, init_w, init_h = clamp_window_rect(
                        saved["x"],
                        saved["y"],
                        saved["width"],
                        saved["height"],
                        monitors,
                    )
                    restored_saved = True
            except Exception as exc:
                diag.log(f"[BOOT 5/6] Warning loading saved window bounds: {exc}")

        diag.log(
            "[BOOT 5/6] Monitors & window geometry | "
            f"dpi_aware={dpi_ok} | monitors_count={len(monitors)} | "
            f"monitors={monitor_summary} | "
            f"target_rect=(x={init_x}, y={init_y}, w={init_w}, h={init_h}) | "
            f"strategy={dock.strategy} | restored_saved={restored_saved} | start_in_tray={start_in_tray}"
        )

        controller.set_initial_normal_bounds(init_x, init_y, init_w, init_h)
        js_api = WindowBridgeApi(controller)

        def _on_wake_focus() -> bool:
            controller.show_and_focus()
            return True

        runtime.set_window_focus_callback(_on_wake_focus)

        # Ensure assets/nodedeck.ico exists for native window title bar, tray, and shortcuts
        icon_candidate = REPO_ROOT / "assets" / "nodedeck.ico"
        if not icon_candidate.is_file():
            try:
                generate_nodedeck_ico(icon_candidate)
            except Exception as exc:
                diag.log(f"[BOOT 5/6] Warning generating nodedeck.ico: {exc}")

        # [BOOT 6/6] pywebview creation (native OS frame for real Windows 11 Aero Snap) & pystray startup
        import webview

        gui_backend = "edgechromium" if os.name == "nt" else None
        storage_dir = resolve_webview2_storage_dir()
        diag.log(
            "[BOOT 6/6] Creating pywebview window | "
            f"gui={gui_backend} | url={target_url} | storage_dir={storage_dir} | "
            f"frameless=False | hidden={start_in_tray}"
        )

        window = webview.create_window(
            title="NodeDeck",
            url=target_url,
            js_api=js_api,
            x=init_x,
            y=init_y,
            width=init_w,
            height=init_h,
            min_size=(MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT),
            frameless=False,
            easy_drag=False,
            resizable=True,
            hidden=start_in_tray,
            background_color=str(theme_spec["captionHex"]),
        )
        controller.attach_window(window)

        shutdown_once = threading.Event()
        tray: Optional[NodeDeckTray] = None
        hotkey: Optional[GlobalHotkeyListener] = None

        def _request_exit() -> None:
            if shutdown_once.is_set():
                return
            shutdown_once.set()
            logger.info("Solicitud de salida recibida desde bandeja del sistema.")
            controller.destroy()

        def _on_closing() -> bool:
            if not shutdown_once.is_set():
                controller.hide_to_tray()
                return False
            return True

        def _on_moved(x: int, y: int) -> None:
            try:
                w = int(getattr(window, "width", init_w))
                h = int(getattr(window, "height", init_h))
                controller.record_user_bounds(int(x), int(y), w, h)
            except Exception:
                pass

        def _on_resized(width: int, height: int) -> None:
            try:
                x = int(getattr(window, "x", init_x))
                y = int(getattr(window, "y", init_y))
                controller.record_user_bounds(x, y, int(width), int(height))
            except Exception:
                pass

        try:
            window.events.closing += _on_closing
            window.events.moved += _on_moved
            window.events.resized += _on_resized
        except Exception:
            pass

        tray = NodeDeckTray(
            on_toggle_visibility=controller.toggle_visibility,
            on_show_and_focus=controller.show_and_focus,
            on_hide_to_tray=controller.hide_to_tray,
            on_redock=lambda: controller.redock_top_vertical(),
            on_exit=_request_exit,
            icon_path=icon_candidate if icon_candidate.is_file() else None,
        )
        hotkey = GlobalHotkeyListener(on_trigger=controller.toggle_visibility)

        def _on_webview_ready() -> None:
            nonlocal window_opened
            window_opened = True
            frame_ok = controller.configure_native_frame(
                theme_id=active_theme,
                icon_path=icon_candidate if icon_candidate.is_file() else None,
            )
            tray_ok = tray.start()
            hotkey_ok = hotkey.start()
            diag.log(
                "[BOOT 6/6] pywebview ready & pystray started | "
                f"native_frame={frame_ok} | tray_started={tray_ok} | hotkey_started={hotkey_ok} | "
                f"start_in_tray={start_in_tray} | rect=({init_x},{init_y},{init_w}x{init_h})"
            )
            logger.info(
                "Ventana lista en x=%s y=%s (%sx%s, estrategia base=%s, bandeja=%s)",
                init_x,
                init_y,
                init_w,
                init_h,
                dock.strategy,
                start_in_tray,
            )

        try:
            webview.start(
                func=_on_webview_ready,
                gui=gui_backend,
                debug=False,
                private_mode=False,
                storage_path=str(storage_dir),
            )
        finally:
            diag.log("[SHUTDOWN] Starting clean desktop shutdown sequence...")
            logger.info("Iniciando secuencia de cierre limpio de NodeDeck Desktop...")
            if hotkey is not None:
                hotkey.stop()
            if tray is not None:
                tray.stop()

            if server_thread is not None:
                server_thread.stop(timeout=12.0)
            controller.destroy()
            if guard is not None:
                guard.release()
            diag.log("[SHUTDOWN] NodeDeck Desktop exited cleanly.")
            logger.info("NodeDeck Desktop cerrado limpiamente.")

        return 0
    except Exception:
        diag.log_traceback("Fatal error during NodeDeck Desktop boot")
        if server_thread is not None:
            try:
                server_thread.stop(timeout=5.0)
            except Exception:
                pass
        if guard is not None:
            try:
                guard.release()
            except Exception:
                pass
        if not window_opened:
            error_dialog_fn(
                "Error al iniciar NodeDeck. Revisa launcher_debug.log en la raíz del proyecto.",
                "NodeDeck",
            )
        return 1
    finally:
        if owned_diag:
            diag.close(restore_hooks=True)
            _ACTIVE_DIAG = None


if __name__ == "__main__":
    raise SystemExit(main())
