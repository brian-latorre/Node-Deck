from __future__ import annotations

import ctypes
from ctypes import wintypes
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

# Win32 window styles preserving full Aero Snap / Win+Arrow / resizing semantics
GWL_STYLE = -16
GWLP_WNDPROC = -4
WS_CAPTION = 0x00C00000
WS_THICKFRAME = 0x00040000
WS_MINIMIZEBOX = 0x00020000
WS_MAXIMIZEBOX = 0x00010000

SWP_NOMOVE = 0x0002
SWP_NOSIZE = 0x0001
SWP_NOZORDER = 0x0004
SWP_FRAMECHANGED = 0x0020
SWP_NOACTIVATE = 0x0010
SWP_SHOWWINDOW = 0x0040

HWND_TOPMOST = -1
HWND_NOTOPMOST = -2

SW_MAXIMIZE = 3
SW_SHOW = 5
SW_RESTORE = 9

# Win32 messages & hit-test constants for borderless native resizing + Aero Snap
WM_NCCALCSIZE = 0x0083
WM_NCHITTEST = 0x0084
WM_NCLBUTTONDOWN = 0x00A1
WM_GETMINMAXINFO = 0x0024

HTCLIENT = 1
HTCAPTION = 2
HTLEFT = 10
HTRIGHT = 11
HTTOP = 12
HTTOPLEFT = 13
HTTOPRIGHT = 14
HTBOTTOM = 15
HTBOTTOMLEFT = 16
HTBOTTOMRIGHT = 17

MONITOR_DEFAULTTONEAREST = 2
RESIZE_BORDER_PX = 6
BOUNDS_SAVE_DEBOUNCE_SECONDS = 0.8


class _RECT(ctypes.Structure):
    _fields_ = [
        ("left", wintypes.LONG),
        ("top", wintypes.LONG),
        ("right", wintypes.LONG),
        ("bottom", wintypes.LONG),
    ]


class _POINT(ctypes.Structure):
    _fields_ = [("x", wintypes.LONG), ("y", wintypes.LONG)]


class _MINMAXINFO(ctypes.Structure):
    _fields_ = [
        ("ptReserved", _POINT),
        ("ptMaxSize", _POINT),
        ("ptMaxPosition", _POINT),
        ("ptMinTrackSize", _POINT),
        ("ptMaxTrackSize", _POINT),
    ]


class _NCCALCSIZE_PARAMS(ctypes.Structure):
    _fields_ = [
        ("rgrc", _RECT * 3),
        ("lppos", ctypes.c_void_p),
    ]


class _MONITORINFO(ctypes.Structure):
    _fields_ = [
        ("cbSize", wintypes.DWORD),
        ("rcMonitor", _RECT),
        ("rcWork", _RECT),
        ("dwFlags", wintypes.DWORD),
    ]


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


def compute_nchittest_region(
    cursor_x: int,
    cursor_y: int,
    win_left: int,
    win_top: int,
    win_right: int,
    win_bottom: int,
    *,
    border_px: int = RESIZE_BORDER_PX,
    is_maximized: bool = False,
) -> int:
    """Pure hit-test calculation for 6px border resizing on all 4 edges and 4 corners."""
    if is_maximized:
        return HTCLIENT

    on_left = win_left <= cursor_x < (win_left + border_px)
    on_right = (win_right - border_px) <= cursor_x <= win_right
    on_top = win_top <= cursor_y < (win_top + border_px)
    on_bottom = (win_bottom - border_px) <= cursor_y <= win_bottom

    if on_top and on_left:
        return HTTOPLEFT
    if on_top and on_right:
        return HTTOPRIGHT
    if on_bottom and on_left:
        return HTBOTTOMLEFT
    if on_bottom and on_right:
        return HTBOTTOMRIGHT
    if on_left:
        return HTLEFT
    if on_right:
        return HTRIGHT
    if on_top:
        return HTTOP
    if on_bottom:
        return HTBOTTOM
    return HTCLIENT


def _signed_loword(value: int) -> int:
    low = value & 0xFFFF
    return low - 0x10000 if low >= 0x8000 else low


def _signed_hiword(value: int) -> int:
    high = (value >> 16) & 0xFFFF
    return high - 0x10000 if high >= 0x8000 else high


class _Win32AeroSnapSubclass:
    """
    Subclasses the native Win32 HWND so a custom-chrome pywebview window retains:
      - WS_THICKFRAME | WS_MAXIMIZEBOX | WS_MINIMIZEBOX | WS_CAPTION
      - Zero default white title bar via WM_NCCALCSIZE (clamping maximized rect to rcWork)
      - Smooth 6px edge/corner resizing via WM_NCHITTEST
      - Native Windows 11 Aero Snap, Snap Layouts & Win+Arrow shortcuts
    """

    def __init__(self, hwnd: int) -> None:
        self.hwnd = hwnd
        self._installed = False
        self._orig_wndproc: Optional[int] = None
        self._wndproc_ref: Any = None

    def install(self) -> bool:
        if os.name != "nt" or not self.hwnd or self._installed:
            return self._installed
        try:
            user32 = ctypes.windll.user32
            is_64 = ctypes.sizeof(ctypes.c_void_p) == 8
            LRESULT = ctypes.c_int64 if is_64 else ctypes.c_long
            WPARAM = ctypes.c_uint64 if is_64 else ctypes.c_uint32
            LPARAM = ctypes.c_int64 if is_64 else ctypes.c_long
            LONG_PTR = ctypes.c_int64 if is_64 else ctypes.c_long

            WNDPROC = ctypes.WINFUNCTYPE(LRESULT, wintypes.HWND, wintypes.UINT, WPARAM, LPARAM)

            set_long_ptr = user32.SetWindowLongPtrW if is_64 else user32.SetWindowLongW
            get_long_ptr = user32.GetWindowLongPtrW if is_64 else user32.GetWindowLongW
            set_long_ptr.argtypes = [wintypes.HWND, ctypes.c_int, LONG_PTR]
            set_long_ptr.restype = LONG_PTR
            get_long_ptr.argtypes = [wintypes.HWND, ctypes.c_int]
            get_long_ptr.restype = LONG_PTR

            user32.CallWindowProcW.argtypes = [
                LONG_PTR,
                wintypes.HWND,
                wintypes.UINT,
                WPARAM,
                LPARAM,
            ]
            user32.CallWindowProcW.restype = LRESULT

            # Preserve WS_THICKFRAME | WS_MAXIMIZEBOX | WS_MINIMIZEBOX | WS_CAPTION for Aero Snap
            style = int(get_long_ptr(self.hwnd, GWL_STYLE))
            next_style = style | WS_THICKFRAME | WS_MAXIMIZEBOX | WS_MINIMIZEBOX | WS_CAPTION
            if next_style != style:
                set_long_ptr(self.hwnd, GWL_STYLE, next_style)

            def _wndproc(hwnd: int, msg: int, wparam: int, lparam: int) -> int:
                if msg == WM_NCCALCSIZE and wparam != 0:
                    params = ctypes.cast(lparam, ctypes.POINTER(_NCCALCSIZE_PARAMS)).contents
                    if user32.IsZoomed(hwnd):
                        hmon = user32.MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST)
                        if hmon:
                            mi = _MONITORINFO()
                            mi.cbSize = ctypes.sizeof(_MONITORINFO)
                            if user32.GetMonitorInfoW(hmon, ctypes.byref(mi)):
                                params.rgrc[0].left = mi.rcWork.left
                                params.rgrc[0].top = mi.rcWork.top
                                params.rgrc[0].right = mi.rcWork.right
                                params.rgrc[0].bottom = mi.rcWork.bottom
                    return 0

                if msg == WM_GETMINMAXINFO and lparam != 0:
                    mmi = ctypes.cast(lparam, ctypes.POINTER(_MINMAXINFO)).contents
                    mmi.ptMinTrackSize.x = MIN_WINDOW_WIDTH
                    mmi.ptMinTrackSize.y = MIN_WINDOW_HEIGHT
                    hmon = user32.MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST)
                    if hmon:
                        mi = _MONITORINFO()
                        mi.cbSize = ctypes.sizeof(_MONITORINFO)
                        if user32.GetMonitorInfoW(hmon, ctypes.byref(mi)):
                            mmi.ptMaxPosition.x = mi.rcWork.left - mi.rcMonitor.left
                            mmi.ptMaxPosition.y = mi.rcWork.top - mi.rcMonitor.top
                            mmi.ptMaxSize.x = mi.rcWork.right - mi.rcWork.left
                            mmi.ptMaxSize.y = mi.rcWork.bottom - mi.rcWork.top
                    return 0

                if msg == WM_NCHITTEST:
                    rect = _RECT()
                    if user32.GetWindowRect(hwnd, ctypes.byref(rect)):
                        cx = _signed_loword(lparam)
                        cy = _signed_hiword(lparam)
                        hit = compute_nchittest_region(
                            cx,
                            cy,
                            rect.left,
                            rect.top,
                            rect.right,
                            rect.bottom,
                            border_px=RESIZE_BORDER_PX,
                            is_maximized=bool(user32.IsZoomed(hwnd)),
                        )
                        if hit != HTCLIENT:
                            return hit

                return int(user32.CallWindowProcW(self._orig_wndproc, hwnd, msg, wparam, lparam))

            self._wndproc_ref = WNDPROC(_wndproc)
            fn_ptr = ctypes.cast(self._wndproc_ref, ctypes.c_void_p).value
            if not fn_ptr:
                return False

            prev = int(set_long_ptr(self.hwnd, GWLP_WNDPROC, fn_ptr))
            if not prev:
                return False

            self._orig_wndproc = prev
            self._installed = True

            # Force Windows to recalculate non-client frame immediately
            user32.SetWindowPos(
                self.hwnd,
                0,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED | SWP_NOACTIVATE,
            )
            return True
        except Exception as exc:
            logger.debug("No se pudo instalar subclass Aero Snap Win32: %s", exc)
            return False

    def uninstall(self) -> None:
        if os.name != "nt" or not self._installed or not self._orig_wndproc:
            return
        try:
            user32 = ctypes.windll.user32
            is_64 = ctypes.sizeof(ctypes.c_void_p) == 8
            set_long_ptr = user32.SetWindowLongPtrW if is_64 else user32.SetWindowLongW
            set_long_ptr(self.hwnd, GWLP_WNDPROC, self._orig_wndproc)
        except Exception:
            pass
        finally:
            self._installed = False
            self._orig_wndproc = None
            self._wndproc_ref = None


def apply_win32_resizable_frame(hwnd: Optional[int]) -> bool:
    """Fallback style-only helper preserving WS_THICKFRAME | WS_MAXIMIZEBOX | WS_MINIMIZEBOX | WS_CAPTION."""
    if os.name != "nt" or not hwnd:
        return False
    try:
        user32 = ctypes.windll.user32
        style = user32.GetWindowLongW(hwnd, GWL_STYLE)
        next_style = style | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_CAPTION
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
        logger.debug("No se pudo aplicar estilos Win32: %s", exc)
        return False


def start_native_window_drag(hwnd: Optional[int]) -> bool:
    """Initiates native Windows Aero Snap drag via ReleaseCapture + WM_NCLBUTTONDOWN(HTCAPTION)."""
    if os.name != "nt" or not hwnd:
        return False
    try:
        user32 = ctypes.windll.user32
        user32.ReleaseCapture()
        user32.SendMessageW(hwnd, WM_NCLBUTTONDOWN, HTCAPTION, 0)
        return True
    except Exception as exc:
        logger.debug("start_native_window_drag falló: %s", exc)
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


def is_window_effectively_visible(hwnd: Optional[int]) -> Optional[bool]:
    """Returns True if Win32 window is visible and not minimized; None outside Windows."""
    if os.name != "nt" or not hwnd:
        return None
    try:
        user32 = ctypes.windll.user32
        return bool(user32.IsWindowVisible(hwnd)) and not bool(user32.IsIconic(hwnd))
    except Exception:
        return None


def is_window_foreground(hwnd: Optional[int]) -> Optional[bool]:
    """Returns True if Win32 window is currently the active foreground window; None outside Windows."""
    if os.name != "nt" or not hwnd:
        return None
    try:
        user32 = ctypes.windll.user32
        fg = int(user32.GetForegroundWindow())
        return fg == int(hwnd)
    except Exception:
        return None


# Win32 DWM attributes for native Windows 11 title bar styling
DWMWA_USE_IMMERSIVE_DARK_MODE = 20
DWMWA_BORDER_COLOR = 34
DWMWA_CAPTION_COLOR = 35
DWMWA_TEXT_COLOR = 36

WM_SETICON = 0x0080
ICON_SMALL = 0
ICON_BIG = 1
IMAGE_ICON = 1
LR_LOADFROMFILE = 0x0010
LR_DEFAULTSIZE = 0x0040

THEME_DWM_COLORS: dict[str, dict[str, Any]] = {
    "plum-rose": {
        "dark": True,
        "captionHex": "#09080C",
        "textHex": "#F3EDF5",
        "borderHex": "#312438",
    },
    "obsidian-graphite": {
        "dark": True,
        "captionHex": "#0C0E12",
        "textHex": "#ECEFF4",
        "borderHex": "#282E38",
    },
    "midnight-indigo": {
        "dark": True,
        "captionHex": "#090D18",
        "textHex": "#EDF2FF",
        "borderHex": "#222E4D",
    },
    "alabaster-plum": {
        "dark": False,
        "captionHex": "#FAF7FA",
        "textHex": "#201724",
        "borderHex": "#DFD4E3",
    },
    "paper-minimal": {
        "dark": False,
        "captionHex": "#F8F9FA",
        "textHex": "#14181F",
        "borderHex": "#D7DCE2",
    },
}


def hex_to_colorref(hex_color: str) -> int:
    """Converts '#RRGGBB' to Win32 COLORREF (0x00BBGGRR)."""
    clean = hex_color.strip().lstrip("#")
    if len(clean) != 6:
        return 0x000C0809
    r = int(clean[0:2], 16)
    g = int(clean[2:4], 16)
    b = int(clean[4:6], 16)
    return (b << 16) | (g << 8) | r


def get_theme_dwm_spec(theme_id: str) -> dict[str, Any]:
    return dict(THEME_DWM_COLORS.get(theme_id, THEME_DWM_COLORS["plum-rose"]))


def apply_dwm_theme(hwnd: Optional[int], theme_id: str = "plum-rose") -> bool:
    """Applies Windows 11 DWM immersive dark mode, caption color, text color, and border color."""
    if os.name != "nt" or not hwnd:
        return False
    spec = get_theme_dwm_spec(theme_id)
    try:
        dwmapi = ctypes.windll.dwmapi
        dark_val = ctypes.c_int(1 if spec["dark"] else 0)
        dwmapi.DwmSetWindowAttribute(
            wintypes.HWND(hwnd),
            DWMWA_USE_IMMERSIVE_DARK_MODE,
            ctypes.byref(dark_val),
            ctypes.sizeof(dark_val),
        )
        caption_val = ctypes.c_uint32(hex_to_colorref(spec["captionHex"]))
        dwmapi.DwmSetWindowAttribute(
            wintypes.HWND(hwnd),
            DWMWA_CAPTION_COLOR,
            ctypes.byref(caption_val),
            ctypes.sizeof(caption_val),
        )
        text_val = ctypes.c_uint32(hex_to_colorref(spec["textHex"]))
        dwmapi.DwmSetWindowAttribute(
            wintypes.HWND(hwnd),
            DWMWA_TEXT_COLOR,
            ctypes.byref(text_val),
            ctypes.sizeof(text_val),
        )
        border_val = ctypes.c_uint32(hex_to_colorref(spec["borderHex"]))
        dwmapi.DwmSetWindowAttribute(
            wintypes.HWND(hwnd),
            DWMWA_BORDER_COLOR,
            ctypes.byref(border_val),
            ctypes.sizeof(border_val),
        )
        return True
    except Exception as exc:
        logger.debug("apply_dwm_theme falló: %s", exc)
        return False


def apply_native_window_icon(hwnd: Optional[int], icon_path: Optional[Path]) -> bool:
    """Applies nodedeck.ico to the native Win32 window title bar and Taskbar icon."""
    if os.name != "nt" or not hwnd or icon_path is None or not icon_path.is_file():
        return False
    try:
        user32 = ctypes.windll.user32
        hicon_big = user32.LoadImageW(
            None,
            str(icon_path),
            IMAGE_ICON,
            32,
            32,
            LR_LOADFROMFILE,
        )
        hicon_small = user32.LoadImageW(
            None,
            str(icon_path),
            IMAGE_ICON,
            16,
            16,
            LR_LOADFROMFILE,
        )
        if hicon_big:
            user32.SendMessageW(hwnd, WM_SETICON, ICON_BIG, hicon_big)
        if hicon_small:
            user32.SendMessageW(hwnd, WM_SETICON, ICON_SMALL, hicon_small)
        return bool(hicon_big or hicon_small)
    except Exception as exc:
        logger.debug("apply_native_window_icon falló: %s", exc)
        return False


def bring_window_to_front_win32(hwnd: Optional[int]) -> bool:
    """
    Reliably restores and focuses a Windows HWND even when invoked from a background thread
    (system tray click, Alt+Q global hotkey, or single-instance /api/window/focus wake).
    """
    if os.name != "nt" or not hwnd:
        return False
    try:
        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32

        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, SW_RESTORE)
        else:
            user32.ShowWindow(hwnd, SW_SHOW)

        try:
            # ASFW_ANY = 0xFFFFFFFF lets background tray/hotkey/launcher wake focus cleanly
            user32.AllowSetForegroundWindow(0xFFFFFFFF)
        except Exception:
            pass

        fg_hwnd = user32.GetForegroundWindow()
        cur_tid = int(kernel32.GetCurrentThreadId())
        fg_tid = int(user32.GetWindowThreadProcessId(fg_hwnd, None)) if fg_hwnd else 0
        target_tid = int(user32.GetWindowThreadProcessId(hwnd, None))

        attached_fg = False
        attached_target = False
        try:
            if fg_tid and fg_tid != cur_tid:
                attached_fg = bool(user32.AttachThreadInput(cur_tid, fg_tid, True))
            if target_tid and target_tid != cur_tid and target_tid != fg_tid:
                attached_target = bool(user32.AttachThreadInput(cur_tid, target_tid, True))

            # Brief topmost pulse bypasses Windows 11 foreground lock even behind elevated apps
            user32.SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
            )
            user32.SetWindowPos(
                hwnd,
                HWND_NOTOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
            )
            user32.BringWindowToTop(hwnd)
            user32.SetForegroundWindow(hwnd)
            user32.SetActiveWindow(hwnd)
        finally:
            if attached_target:
                user32.AttachThreadInput(cur_tid, target_tid, False)
            if attached_fg:
                user32.AttachThreadInput(cur_tid, fg_tid, False)
        return True
    except Exception as exc:
        logger.debug("bring_window_to_front_win32 falló: %s", exc)
        return False


class DesktopWindowController:
    """Manages native Windows 11 pywebview window lifecycle, DWM theming, docking, and debounced persistence."""

    def __init__(
        self,
        url: str,
        *,
        on_bounds_changed: Optional[Callable[[int, int, int, int], None]] = None,
        bounds_debounce_seconds: float = BOUNDS_SAVE_DEBOUNCE_SECONDS,
        native_frame: bool = True,
        initial_visible: bool = True,
    ) -> None:
        self.url = url
        self.native_frame = bool(native_frame)
        self._window: Any = None
        self._lock = threading.Lock()
        self._visible = bool(initial_visible)
        self._maximized = False
        self._current_theme = "plum-rose"
        self._on_bounds_changed = on_bounds_changed
        self._bounds_debounce_seconds = max(0.05, float(bounds_debounce_seconds))
        self._bounds_timer: Optional[threading.Timer] = None
        self._pending_bounds: Optional[tuple[int, int, int, int]] = None
        self._subclass: Optional[_Win32AeroSnapSubclass] = None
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

    def configure_native_frame(
        self,
        *,
        theme_id: str = "plum-rose",
        icon_path: Optional[Path] = None,
    ) -> bool:
        """
        Configures the Win32 HWND.
        - In native_frame=True mode (Windows 11 default): preserves the standard OS frame so
          Aero Snap, Snap Layouts, corner/edge resize, and Win+Arrow work 100% natively,
          while applying DWM caption/border colors and the NodeDeck window icon.
        - In legacy frameless mode: installs _Win32AeroSnapSubclass.
        """
        self._current_theme = theme_id or "plum-rose"
        with self._lock:
            hwnd = _extract_hwnd(self._window)
        if not hwnd:
            return False

        if self.native_frame:
            style_ok = apply_win32_resizable_frame(hwnd)
            apply_dwm_theme(hwnd, self._current_theme)
            apply_native_window_icon(hwnd, icon_path)
            return style_ok

        subclass = _Win32AeroSnapSubclass(hwnd)
        if subclass.install():
            with self._lock:
                self._subclass = subclass
            apply_native_window_icon(hwnd, icon_path)
            return True
        return apply_win32_resizable_frame(hwnd)

    def set_theme(self, theme_id: str) -> bool:
        """Updates native Windows 11 DWM title bar & border color dynamically."""
        self._current_theme = theme_id or "plum-rose"
        with self._lock:
            hwnd = _extract_hwnd(self._window)
        return apply_dwm_theme(hwnd, self._current_theme)

    def start_native_drag(self) -> bool:
        """Starts native Win32 caption drag when running in legacy frameless mode."""
        if self.native_frame:
            return False
        with self._lock:
            hwnd = _extract_hwnd(self._window)
        return start_native_window_drag(hwnd)

    def set_initial_normal_bounds(self, x: int, y: int, width: int, height: int) -> None:
        with self._lock:
            self._normal_bounds = (
                int(x),
                int(y),
                max(MIN_WINDOW_WIDTH, int(width)),
                max(MIN_WINDOW_HEIGHT, int(height)),
            )

    def _flush_debounced_bounds(self) -> None:
        callback = None
        bounds: Optional[tuple[int, int, int, int]] = None
        with self._lock:
            bounds = self._pending_bounds
            self._pending_bounds = None
            self._bounds_timer = None
            callback = self._on_bounds_changed
        if callback is not None and bounds is not None:
            try:
                callback(*bounds)
            except Exception as exc:
                logger.debug("No se pudieron guardar límites de ventana: %s", exc)

    def record_user_bounds(self, x: int, y: int, width: int, height: int) -> None:
        """Silently debounces (800ms) saving normal user bounds in SQLite with zero UI toast spam."""
        if width < MIN_WINDOW_WIDTH or height < MIN_WINDOW_HEIGHT:
            return
        with self._lock:
            if self._maximized:
                return
            if os.name == "nt":
                hwnd = _extract_hwnd(self._window)
                if hwnd and ctypes.windll.user32.IsZoomed(hwnd):
                    return
            rect = (int(x), int(y), int(width), int(height))
            self._normal_bounds = rect
            self._pending_bounds = rect
            if self._bounds_timer is not None:
                self._bounds_timer.cancel()
            if self._on_bounds_changed is not None:
                timer = threading.Timer(
                    self._bounds_debounce_seconds,
                    self._flush_debounced_bounds,
                )
                timer.daemon = True
                self._bounds_timer = timer
                timer.start()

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
            hwnd = _extract_hwnd(self._window)
            # Only restore if minimized so we never break a maximized/snapped window state
            if os.name == "nt" and hwnd:
                try:
                    if ctypes.windll.user32.IsIconic(hwnd):
                        self._window.restore()
                except Exception:
                    pass
            else:
                try:
                    self._window.restore()
                except Exception:
                    pass

            focused_native = bring_window_to_front_win32(hwnd)
            if not focused_native:
                try:
                    if hasattr(self._window, "on_top"):
                        self._window.on_top = True
                        self._window.on_top = False
                except Exception:
                    pass
            self._visible = True

    def is_visible_and_active(self) -> bool:
        """Checks actual Win32 visibility/minimized state (falling back to cached flag off-Windows)."""
        with self._lock:
            if self._window is None:
                return False
            hwnd = _extract_hwnd(self._window)
            native_visible = is_window_effectively_visible(hwnd)
            if native_visible is not None:
                self._visible = native_visible
                return native_visible
            return self._visible

    def toggle_visibility(self) -> None:
        """
        Smart toggle for Alt+Q and tray clicks:
        - If hidden, minimized, or buried behind another window on Windows -> brings to front.
        - If already visible and in foreground -> hides cleanly to tray.
        """
        with self._lock:
            window = self._window
            hwnd = _extract_hwnd(window) if window is not None else None
            native_visible = is_window_effectively_visible(hwnd)
            native_fg = is_window_foreground(hwnd)
            currently_visible = self._visible if native_visible is None else native_visible

        if not currently_visible:
            self.show_and_focus()
            return

        if native_fg is False:
            self.show_and_focus()
            return

        self.hide_to_tray()

    def toggle_maximize(self) -> bool:
        """
        Toggles cleanly between native Work-Area Maximize and normal bounds.
        """
        monitors = enumerate_work_areas()
        with self._lock:
            if self._window is None:
                return False

            if os.name == "nt" and (self.native_frame or self._subclass is not None):
                hwnd = _extract_hwnd(self._window)
                if hwnd:
                    user32 = ctypes.windll.user32
                    if user32.IsZoomed(hwnd):
                        user32.ShowWindow(hwnd, SW_RESTORE)
                        self._maximized = False
                    else:
                        user32.ShowWindow(hwnd, SW_MAXIMIZE)
                        self._maximized = True
                    return self._maximized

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
                hwnd = _extract_hwnd(self._window)
                if os.name == "nt" and hwnd:
                    if ctypes.windll.user32.IsZoomed(hwnd) or ctypes.windll.user32.IsIconic(hwnd):
                        ctypes.windll.user32.ShowWindow(hwnd, SW_RESTORE)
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
                    bring_window_to_front_win32(hwnd)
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
            if self._bounds_timer is not None:
                self._bounds_timer.cancel()
                self._bounds_timer = None
            if self._subclass is not None:
                self._subclass.uninstall()
                self._subclass = None
            if self._window is not None:
                try:
                    self._window.destroy()
                except Exception:
                    pass
                self._window = None


class WindowBridgeApi:
    """JS bridge exposed as window.pywebview.api for WindowTitleBar controls & native DWM theme sync."""

    def __init__(self, controller: DesktopWindowController) -> None:
        self._controller = controller

    def get_window_mode(self) -> dict[str, Any]:
        return {"nativeFrame": self._controller.native_frame}

    def set_window_theme(self, theme_id: str) -> dict[str, Any]:
        return {"ok": self._controller.set_theme(str(theme_id))}

    def start_native_drag(self) -> dict[str, Any]:
        return {"ok": self._controller.start_native_drag()}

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
