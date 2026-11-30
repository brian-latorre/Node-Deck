from __future__ import annotations

import ctypes
import logging
import os
import threading
from pathlib import Path
from typing import Any, Callable, Optional

from app.desktop.monitors import (
    MIN_WINDOW_HEIGHT,
    MIN_WINDOW_WIDTH,
    DockRect,
    clamp_window_rect,
    compute_dock_geometry,
    compute_work_area_maximize,
    enumerate_work_areas,
)

logger = logging.getLogger("nodedeck.desktop.window")

# Win32 window style constants for borderless native resizing without title bar chrome
GWL_STYLE = -16
WS_THICKFRAME = 0x00040000
WS_MINIMIZEBOX = 0x00020000
WS_MAXIMIZEBOX = 0x00010000
SWP_NOMOVE = 0x0002
SWP_NOSIZE = 0x0001
SWP_NOZORDER = 0x0004
SWP_FRAMECHANGED = 0x0020
SWP_NOACTIVATE = 0x0010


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


def _extract_hwnd(window: Any) -> Optional[int]:
    """Best-effort extraction of the native Win32 HWND from a pywebview Window."""
    if os.name != "nt" or window is None:
        return None
    for attr in ("native", "_window"):
        obj = getattr(window, attr, None)
        if obj is None:
            continue
        handle = getattr(obj, "Handle", None)
        if handle is not None:
            try:
                return int(handle.ToInt64()) if hasattr(handle, "ToInt64") else int(handle)
            except Exception:
                pass
    try:
        title = getattr(window, "title", "NodeDeck")
        hwnd = ctypes.windll.user32.FindWindowW(None, str(title))
        return int(hwnd) if hwnd else None
    except Exception:
        return None


def apply_win32_resizable_frame(hwnd: Optional[int]) -> bool:
    """
    Ensures a frameless WebView2 window on Windows keeps WS_THICKFRAME + MIN/MAX styles
    so all 4 edges and corners remain smoothly resizable via native Win32 hit-testing.
    """
    if os.name != "nt" or not hwnd:
        return False
    try:
        user32 = ctypes.windll.user32
        style = user32.GetWindowLongW(hwnd, GWL_STYLE)
        next_style = style | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX
        if next_style != style:
            user32.SetWindowLongW(hwnd, GWL_STYLE, next_style)
            user32.SetWindowPos(
                hwnd,
                0,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED | SWP_NOACTIVATE,
            )
        return True
    except Exception as exc:
        logger.debug("No se pudo aplicar WS_THICKFRAME: %s", exc)
        return False


def move_and_resize_win32(hwnd: Optional[int], x: int, y: int, width: int, height: int) -> bool:
    """Moves and resizes using physical coordinates directly via Win32 SetWindowPos."""
    if os.name != "nt" or not hwnd:
        return False
    try:
        user32 = ctypes.windll.user32
        ok = user32.SetWindowPos(
            hwnd,
            0,
            int(x),
            int(y),
            max(MIN_WINDOW_WIDTH, int(width)),
            max(MIN_WINDOW_HEIGHT, int(height)),
            SWP_NOZORDER | SWP_FRAMECHANGED,
        )
        return bool(ok)
    except Exception as exc:
        logger.debug("SetWindowPos falló: %s", exc)
        return False


class DesktopWindowController:
    """Manages frameless pywebview window lifecycle, work-area maximize, docking, and persistence."""

    def __init__(
        self,
        url: str,
        *,
        on_bounds_changed: Optional[Callable[[int, int, int, int], None]] = None,
    ) -> None:
        self.url = url
        self._window: Any = None
        self._lock = threading.Lock()
        self._visible = True
        self._maximized = False
        self._on_bounds_changed = on_bounds_changed
        self._last_dock: DockRect = compute_dock_geometry(
            enumerate_work_areas(), logical_size=(os.name == "nt")
        )
        self._normal_bounds: tuple[int, int, int, int] = (
            self._last_dock.x,
            self._last_dock.y,
            self._last_dock.width,
            self._last_dock.height,
        )

    def attach_window(self, window: Any) -> None:
        with self._lock:
            self._window = window

    def configure_native_frame(self) -> bool:
        """Applies WS_THICKFRAME so borderless edges remain smoothly resizable on Windows."""
        with self._lock:
            hwnd = _extract_hwnd(self._window)
        return apply_win32_resizable_frame(hwnd)

    def set_initial_normal_bounds(self, x: int, y: int, width: int, height: int) -> None:
        with self._lock:
            self._normal_bounds = (
                int(x),
                int(y),
                max(MIN_WINDOW_WIDTH, int(width)),
                max(MIN_WINDOW_HEIGHT, int(height)),
            )

    def record_user_bounds(self, x: int, y: int, width: int, height: int) -> None:
        """Persists user-chosen normal window bounds (ignored while work-area maximized)."""
        if width < MIN_WINDOW_WIDTH or height < MIN_WINDOW_HEIGHT:
            return
        callback = None
        with self._lock:
            if self._maximized:
                return
            self._normal_bounds = (int(x), int(y), int(width), int(height))
            callback = self._on_bounds_changed
        if callback is not None:
            try:
                callback(int(x), int(y), int(width), int(height))
            except Exception as exc:
                logger.debug("No se pudieron guardar límites de ventana: %s", exc)

    def compute_current_dock(self, *, logical_size: Optional[bool] = None) -> DockRect:
        use_logical = (os.name == "nt") if logical_size is None else logical_size
        self._last_dock = compute_dock_geometry(
            enumerate_work_areas(), logical_size=use_logical
        )
        return self._last_dock

    def _apply_rect_locked(self, x: int, y: int, width: int, height: int, *, physical: bool = False) -> None:
        """Applies geometry safely using Win32 SetWindowPos when physical=True or pywebview APIs."""
        if self._window is None:
            return
        safe_w = max(MIN_WINDOW_WIDTH, int(width))
        safe_h = max(MIN_WINDOW_HEIGHT, int(height))
        if physical and os.name == "nt":
            hwnd = _extract_hwnd(self._window)
            if move_and_resize_win32(hwnd, x, y, safe_w, safe_h):
                return
        try:
            self._window.move(int(x), int(y))
            self._window.resize(safe_w, safe_h)
        except Exception as exc:
            logger.warning("Error al aplicar geometría de ventana: %s", exc)

    def _read_current_rect_locked(self) -> tuple[int, int, int, int]:
        if self._window is not None:
            try:
                x = int(getattr(self._window, "x", self._normal_bounds[0]))
                y = int(getattr(self._window, "y", self._normal_bounds[1]))
                w = max(MIN_WINDOW_WIDTH, int(getattr(self._window, "width", self._normal_bounds[2])))
                h = max(MIN_WINDOW_HEIGHT, int(getattr(self._window, "height", self._normal_bounds[3])))
                return (x, y, w, h)
            except Exception:
                pass
        return self._normal_bounds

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
                if hasattr(self._window, "on_top"):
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
        """
        Toggles cleanly between Work-Area Maximize (strictly rcWork, respecting the taskbar
        and never entering borderless fullscreen) and the user's saved normal bounds.
        """
        monitors = enumerate_work_areas()
        with self._lock:
            if self._window is None:
                return False
            if self._maximized:
                rx, ry, rw, rh = clamp_window_rect(
                    *self._normal_bounds, monitors=monitors
                )
                self._apply_rect_locked(rx, ry, rw, rh, physical=False)
                self._maximized = False
            else:
                cur_x, cur_y, cur_w, cur_h = self._read_current_rect_locked()
                if cur_w >= MIN_WINDOW_WIDTH and cur_h >= MIN_WINDOW_HEIGHT:
                    self._normal_bounds = (cur_x, cur_y, cur_w, cur_h)
                work_rect = compute_work_area_maximize(
                    monitors,
                    current_x=cur_x + cur_w // 2,
                    current_y=cur_y + cur_h // 2,
                    logical_size=False,
                )
                # Use physical SetWindowPos on Windows so work-area maximize aligns pixel-exact with rcWork
                self._apply_rect_locked(
                    work_rect.x,
                    work_rect.y,
                    work_rect.width,
                    work_rect.height,
                    physical=(os.name == "nt"),
                )
                self._maximized = True
            return self._maximized

    def redock_top_vertical(self) -> dict[str, Any]:
        """Snaps reliably to the top half of the left portrait monitor (DPI-safe)."""
        monitors = enumerate_work_areas()
        physical_dock = compute_dock_geometry(monitors, logical_size=False)
        logical_dock = compute_dock_geometry(monitors, logical_size=(os.name == "nt"))
        self._last_dock = logical_dock

        callback = None
        with self._lock:
            if self._window is not None:
                self._maximized = False
                try:
                    self._window.show()
                except Exception:
                    pass
                if os.name == "nt":
                    self._apply_rect_locked(
                        physical_dock.x,
                        physical_dock.y,
                        physical_dock.width,
                        physical_dock.height,
                        physical=True,
                    )
                else:
                    self._apply_rect_locked(
                        logical_dock.x,
                        logical_dock.y,
                        logical_dock.width,
                        logical_dock.height,
                        physical=False,
                    )
                self._normal_bounds = (
                    logical_dock.x,
                    logical_dock.y,
                    logical_dock.width,
                    logical_dock.height,
                )
                self._visible = True
                callback = self._on_bounds_changed

        if callback is not None:
            try:
                callback(*self._normal_bounds)
            except Exception:
                pass

        return {
            "x": physical_dock.x,
            "y": physical_dock.y,
            "width": physical_dock.width,
            "height": physical_dock.height,
            "strategy": physical_dock.strategy,
            "scaleFactor": physical_dock.scale_factor,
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
