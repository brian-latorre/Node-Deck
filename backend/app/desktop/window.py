from __future__ import annotations

import logging
import os
import threading
from pathlib import Path
from typing import Any, Optional

from app.desktop.monitors import (
    DockRect,
    compute_dock_geometry,
    enumerate_work_areas,
)

logger = logging.getLogger("nodedeck.desktop.window")


def resolve_webview2_storage_dir() -> Path:
    """Return persistent WebView2 user-data directory under %LOCALAPPDATA%\\NodeDeck\\webview2."""
    if os.name == "nt":
        local_appdata = os.environ.get("LOCALAPPDATA")
        base = Path(local_appdata) if local_appdata else Path.home() / "AppData" / "Local"
        target = base / "NodeDeck" / "webview2"
    else:
        target = Path.home() / ".local" / "share" / "nodedeck" / "webview2"
    target.mkdir(parents=True, exist_ok=True)
    return target


class DesktopWindowController:
    """Manages frameless pywebview window lifecycle, docking, visibility, and focus."""

    def __init__(self, url: str) -> None:
        self.url = url
        self._window: Any = None
        self._lock = threading.Lock()
        self._visible = True
        self._maximized = False
        self._last_dock: DockRect = compute_dock_geometry(enumerate_work_areas())

    def attach_window(self, window: Any) -> None:
        with self._lock:
            self._window = window

    def compute_current_dock(self) -> DockRect:
        self._last_dock = compute_dock_geometry(enumerate_work_areas())
        return self._last_dock

    def minimize(self) -> None:
        with self._lock:
            if self._window is not None:
                self._window.minimize()

    def hide_to_tray(self) -> None:
        with self._lock:
            if self._window is not None:
                self._window.hide()
                self._visible = False

    def show_and_focus(self) -> None:
        with self._lock:
            if self._window is None:
                return
            try:
                self._window.show()
            except Exception:
                pass
            try:
                self._window.restore()
            except Exception:
                pass
            try:
                # pywebview bring-to-front support on Windows
                on_top_supported = hasattr(self._window, "on_top")
                if on_top_supported:
                    self._window.on_top = True
                    self._window.on_top = False
            except Exception:
                pass
            self._visible = True

    def toggle_visibility(self) -> None:
        with self._lock:
            currently_visible = self._visible
        if currently_visible:
            self.hide_to_tray()
        else:
            self.show_and_focus()

    def toggle_maximize(self) -> bool:
        with self._lock:
            if self._window is None:
                return False
            if self._maximized:
                self._window.restore()
                self._maximized = False
            else:
                self._window.maximize()
                self._maximized = True
            return self._maximized

    def redock_top_vertical(self) -> dict[str, Any]:
        dock = self.compute_current_dock()
        with self._lock:
            if self._window is not None:
                if self._maximized:
                    try:
                        self._window.restore()
                    except Exception:
                        pass
                    self._maximized = False
                try:
                    self._window.show()
                except Exception:
                    pass
                try:
                    self._window.move(dock.x, dock.y)
                    self._window.resize(dock.width, dock.height)
                except Exception as exc:
                    logger.warning("Error al reanclar ventana: %s", exc)
                self._visible = True
        return {
            "x": dock.x,
            "y": dock.y,
            "width": dock.width,
            "height": dock.height,
            "strategy": dock.strategy,
        }

    def destroy(self) -> None:
        with self._lock:
            if self._window is not None:
                try:
                    self._window.destroy()
                except Exception:
                    pass
                self._window = None


class WindowBridgeApi:
    """JS bridge exposed as window.pywebview.api for WindowTitleBar controls."""

    def __init__(self, controller: DesktopWindowController) -> None:
        self._controller = controller

    def minimize(self) -> dict[str, Any]:
        self._controller.minimize()
        return {"ok": True}

    def hide_to_tray(self) -> dict[str, Any]:
        self._controller.hide_to_tray()
        return {"ok": True}

    def toggle_maximize(self) -> bool:
        return self._controller.toggle_maximize()

    def close(self) -> dict[str, Any]:
        # Hide to tray by default so FastAPI + FastMCP remain alive in background.
        self._controller.hide_to_tray()
        return {"ok": True, "hiddenToTray": True}

    def redock_top_vertical(self) -> dict[str, Any]:
        return self._controller.redock_top_vertical()
