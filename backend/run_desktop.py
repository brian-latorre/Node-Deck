from __future__ import annotations

import logging
import os
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Optional

# Ensure backend/ is importable regardless of current working directory
BACKEND_DIR = Path(__file__).resolve().parent
REPO_ROOT = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.config import Settings
from app.core.logging_config import configure_logging
from app.desktop.hotkey import GlobalHotkeyListener
from app.desktop.monitors import enable_per_monitor_dpi_awareness
from app.desktop.single_instance import SingleInstanceGuard, signal_existing_instance
from app.desktop.tray import NodeDeckTray
from app.desktop.window import (
    DesktopWindowController,
    WindowBridgeApi,
    resolve_webview2_storage_dir,
)
from app.main import create_app

logger = logging.getLogger("nodedeck.desktop")


def _wait_for_health(health_url: str, timeout_seconds: float = 12.0) -> bool:
    """Polls local FastAPI /api/health until responsive or timeout expires."""
    deadline = time.monotonic() + timeout_seconds
    while time.monotonic() < deadline:
        try:
            req = urllib.request.Request(health_url, method="GET")
            with urllib.request.urlopen(req, timeout=0.6) as resp:
                if resp.status == 200:
                    return True
        except (urllib.error.URLError, TimeoutError, OSError):
            time.sleep(0.15)
    return False


class _UvicornThread:
    """Runs uvicorn.Server cleanly inside a dedicated daemon thread."""

    def __init__(self, app: object, host: str, port: int) -> None:
        import uvicorn

        config = uvicorn.Config(
            app=app,
            host=host,
            port=port,
            log_level="warning",
            access_log=False,
            loop="asyncio",
        )
        self.server = uvicorn.Server(config)
        # Prevent uvicorn from installing signal handlers on a non-main thread.
        self.server.install_signal_handlers = lambda: None  # type: ignore[method-assign]
        self._thread = threading.Thread(
            target=self.server.run,
            name="NodeDeckUvicornThread",
            daemon=True,
        )

    def start(self) -> None:
        self._thread.start()

    def stop(self, timeout: float = 10.0) -> None:
        self.server.should_exit = True
        self._thread.join(timeout=timeout)


def main() -> int:
    # 1. Single-instance guard before booting backend or UI.
    guard = SingleInstanceGuard()
    if not guard.acquire():
        cfg = Settings()
        signal_existing_instance(host=cfg.host, port=cfg.port)
        return 0

    # 2. Configure rotating logs (console suppressed under pythonw.exe).
    has_console = sys.stdout is not None and hasattr(sys.stdout, "isatty") and sys.stdout.isatty()
    log_path = configure_logging(console=has_console)
    logger.info("Iniciando NodeDeck Desktop (log: %s)", log_path)

    # 3. Enable Per-Monitor DPI Awareness v2 before computing work areas / window size.
    enable_per_monitor_dpi_awareness()

    cfg = Settings()
    dist_dir = cfg.resolve_dist_dir()
    app = create_app(
        settings=cfg,
        start_watchers=True,
        dist_dir=dist_dir,
        enable_logging=False,
    )

    base_url = f"http://{cfg.host}:{cfg.port}"
    health_url = f"{base_url}/api/health"

    # Decide frontend URL: same-origin dist/ by default, Vite fallback only if dist/ absent.
    if getattr(app.state, "serving_static_dist", False):
        target_url = base_url
    else:
        target_url = os.environ.get("NODEDECK_DEV_URL", "http://127.0.0.1:5173")
        logger.warning(
            "No se encontró dist/ compilado en %s. Usando URL de desarrollo %s",
            dist_dir,
            target_url,
        )

    server_thread = _UvicornThread(app, host=cfg.host, port=cfg.port)
    server_thread.start()

    if not _wait_for_health(health_url, timeout_seconds=12.0):
        logger.error("El servidor FastAPI local no respondió en %s", health_url)
        server_thread.stop(timeout=5.0)
        guard.release()
        return 1

    import webview

    controller = DesktopWindowController(url=target_url)
    dock = controller.compute_current_dock()
    js_api = WindowBridgeApi(controller)

    # Wire single-instance wake endpoint (/api/window/focus) -> native focus.
    def _on_wake_focus() -> bool:
        controller.show_and_focus()
        return True

    app.state.runtime.set_window_focus_callback(_on_wake_focus)

    window = webview.create_window(
        title="NodeDeck",
        url=target_url,
        js_api=js_api,
        x=dock.x,
        y=dock.y,
        width=dock.width,
        height=dock.height,
        min_size=(820, 620),
        frameless=True,
        easy_drag=False,
        resizable=True,
        background_color="#0B0E14",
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
        # Closing the window hides to tray unless full exit was requested via tray menu.
        if not shutdown_once.is_set():
            controller.hide_to_tray()
            return False
        return True

    try:
        window.events.closing += _on_closing
    except Exception:
        pass

    icon_candidate = REPO_ROOT / "assets" / "nodedeck.ico"
    tray = NodeDeckTray(
        on_toggle_visibility=controller.toggle_visibility,
        on_redock=lambda: controller.redock_top_vertical(),
        on_exit=_request_exit,
        icon_path=icon_candidate if icon_candidate.is_file() else None,
    )
    hotkey = GlobalHotkeyListener(on_trigger=controller.toggle_visibility)

    def _on_webview_ready() -> None:
        tray.start()
        hotkey.start()
        logger.info(
            "Ventana anclada (%s) en x=%s y=%s (%sx%s)",
            dock.strategy,
            dock.x,
            dock.y,
            dock.width,
            dock.height,
        )

    storage_dir = resolve_webview2_storage_dir()

    try:
        webview.start(
            func=_on_webview_ready,
            gui="edgechromium" if os.name == "nt" else None,
            debug=False,
            private_mode=False,
            storage_path=str(storage_dir),
        )
    finally:
        logger.info("Iniciando secuencia de cierre limpio de NodeDeck Desktop...")
        # Stop global hotkey & system tray first so no late callbacks fire.
        if hotkey is not None:
            hotkey.stop()
        if tray is not None:
            tray.stop()

        # Stop uvicorn -> triggers FastAPI lifespan shutdown:
        # 1) Terminates ephemeral & running Service Deck child process trees via psutil
        # 2) Stops watchdog observers & background polling loops
        # 3) Closes SQLite cleanly
        server_thread.stop(timeout=12.0)

        # Ensure native window & single-instance mutex are released.
        controller.destroy()
        guard.release()
        logger.info("NodeDeck Desktop cerrado limpiamente.")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
