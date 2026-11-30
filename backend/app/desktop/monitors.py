from __future__ import annotations

import ctypes
import logging
import os
from dataclasses import dataclass
from typing import Optional, Sequence

logger = logging.getLogger("nodedeck.desktop.monitors")

DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
MONITORINFOF_PRIMARY = 0x00000001
MDT_EFFECTIVE_DPI = 0

MIN_WINDOW_WIDTH = 640
MIN_WINDOW_HEIGHT = 520


@dataclass(frozen=True)
class MonitorWorkArea:
    """Usable screen rectangle (rcWork) excluding the Windows taskbar, with effective DPI."""

    left: int
    top: int
    right: int
    bottom: int
    is_primary: bool = False
    dpi_x: int = 96
    dpi_y: int = 96

    @property
    def width(self) -> int:
        return max(0, self.right - self.left)

    @property
    def height(self) -> int:
        return max(0, self.bottom - self.top)

    @property
    def is_portrait(self) -> bool:
        return self.height > self.width

    @property
    def scale_factor(self) -> float:
        return max(1.0, self.dpi_x / 96.0)

    def contains_point(self, x: int, y: int) -> bool:
        return self.left <= x < self.right and self.top <= y < self.bottom


@dataclass(frozen=True)
class DockRect:
    x: int
    y: int
    width: int
    height: int
    monitor_index: int
    strategy: str
    scale_factor: float = 1.0


def to_logical_size(physical_px: int, scale_factor: float, minimum: int = 0) -> int:
    """Converts physical monitor pixels into logical DIPs expected by pywebview on Windows."""
    factor = max(1.0, float(scale_factor))
    logical = int(round(physical_px / factor))
    return max(minimum, logical)


def clamp_window_rect(
    x: int,
    y: int,
    width: int,
    height: int,
    monitors: Sequence[MonitorWorkArea],
    *,
    min_width: int = MIN_WINDOW_WIDTH,
    min_height: int = MIN_WINDOW_HEIGHT,
) -> tuple[int, int, int, int]:
    """Ensures a restored window rectangle has valid minimum dimensions and sits on a monitor."""
    safe_w = max(min_width, int(width))
    safe_h = max(min_height, int(height))
    safe_x = int(x)
    safe_y = int(y)

    if not monitors:
        return safe_x, safe_y, safe_w, safe_h

    # Check if top-left or center lies within any monitor work area.
    center_x = safe_x + safe_w // 2
    center_y = safe_y + safe_h // 2
    host = next(
        (m for m in monitors if m.contains_point(center_x, center_y) or m.contains_point(safe_x, safe_y)),
        None,
    )
    if host is None:
        host = next((m for m in monitors if m.is_primary), monitors[0])
        safe_w = min(safe_w, max(min_width, host.width))
        safe_h = min(safe_h, max(min_height, host.height))
        safe_x = host.left + max(0, (host.width - safe_w) // 2)
        safe_y = host.top + max(0, (host.height - safe_h) // 2)
    else:
        max_w = max(min_width, host.width)
        max_h = max(min_height, host.height)
        safe_w = min(safe_w, max_w)
        safe_h = min(safe_h, max_h)

    return safe_x, safe_y, safe_w, safe_h


def enable_per_monitor_dpi_awareness() -> bool:
    """Enable Per-Monitor V2 DPI awareness before any window creation on Windows."""
    if os.name != "nt":
        return False
    try:
        user32 = ctypes.windll.user32
        user32.SetProcessDpiAwarenessContext.argtypes = [ctypes.c_void_p]
        user32.SetProcessDpiAwarenessContext.restype = ctypes.c_bool
        if user32.SetProcessDpiAwarenessContext(
            ctypes.c_void_p(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)
        ):
            return True
    except Exception:
        pass

    try:
        shcore = ctypes.windll.shcore
        shcore.SetProcessDpiAwareness(2)  # PROCESS_PER_MONITOR_DPI_AWARE
        return True
    except Exception as exc:
        logger.debug("DPI awareness fallback failed: %s", exc)
        return False


def _query_monitor_dpi(hmonitor: object) -> tuple[int, int]:
    """Queries effective DPI (x, y) for an HMONITOR via shcore.GetDpiForMonitor."""
    if os.name != "nt":
        return (96, 96)
    try:
        shcore = ctypes.windll.shcore
        dpi_x = ctypes.c_uint(96)
        dpi_y = ctypes.c_uint(96)
        hr = shcore.GetDpiForMonitor(
            hmonitor,
            MDT_EFFECTIVE_DPI,
            ctypes.byref(dpi_x),
            ctypes.byref(dpi_y),
        )
        if hr == 0 and dpi_x.value >= 96 and dpi_y.value >= 96:
            return (int(dpi_x.value), int(dpi_y.value))
    except Exception:
        pass
    return (96, 96)


def enumerate_work_areas() -> list[MonitorWorkArea]:
    """Enumerate all connected display rcWork rectangles and DPI using Win32 APIs."""
    if os.name != "nt":
        return [MonitorWorkArea(left=0, top=0, right=1920, bottom=1040, is_primary=True)]

    from ctypes import wintypes

    class RECT(ctypes.Structure):
        _fields_ = [
            ("left", wintypes.LONG),
            ("top", wintypes.LONG),
            ("right", wintypes.LONG),
            ("bottom", wintypes.LONG),
        ]

    class MONITORINFO(ctypes.Structure):
        _fields_ = [
            ("cbSize", wintypes.DWORD),
            ("rcMonitor", RECT),
            ("rcWork", RECT),
            ("dwFlags", wintypes.DWORD),
        ]

    monitors: list[MonitorWorkArea] = []
    user32 = ctypes.windll.user32

    MONITORENUMPROC = ctypes.WINFUNCTYPE(
        wintypes.BOOL,
        wintypes.HMONITOR,
        wintypes.HDC,
        ctypes.POINTER(RECT),
        wintypes.LPARAM,
    )

    def _callback(hmonitor, _hdc, _lprect, _lparam) -> bool:
        info = MONITORINFO()
        info.cbSize = ctypes.sizeof(MONITORINFO)
        if user32.GetMonitorInfoW(hmonitor, ctypes.byref(info)):
            work = info.rcWork
            dpi_x, dpi_y = _query_monitor_dpi(hmonitor)
            monitors.append(
                MonitorWorkArea(
                    left=int(work.left),
                    top=int(work.top),
                    right=int(work.right),
                    bottom=int(work.bottom),
                    is_primary=bool(info.dwFlags & MONITORINFOF_PRIMARY),
                    dpi_x=dpi_x,
                    dpi_y=dpi_y,
                )
            )
        return True

    cb = MONITORENUMPROC(_callback)
    user32.EnumDisplayMonitors(0, 0, cb, 0)
    return monitors


def compute_work_area_maximize(
    monitors: Sequence[MonitorWorkArea],
    current_x: Optional[int] = None,
    current_y: Optional[int] = None,
    *,
    logical_size: bool = False,
) -> DockRect:
    """
    Computes a work-area maximized rect (strictly rcWork, respecting the Windows taskbar,
    never borderless fullscreen) for the monitor containing (current_x, current_y).
    """
    if not monitors:
        return DockRect(
            x=0,
            y=0,
            width=1080,
            height=960,
            monitor_index=0,
            strategy="work-area-maximize",
            scale_factor=1.0,
        )

    indexed = list(enumerate(monitors))
    target_pair = None
    if current_x is not None and current_y is not None:
        target_pair = next(
            ((idx, m) for idx, m in indexed if m.contains_point(current_x, current_y)),
            None,
        )
    if target_pair is None:
        target_pair = next(
            ((idx, m) for idx, m in indexed if m.is_primary),
            indexed[0],
        )

    target_idx, target = target_pair
    width = (
        to_logical_size(target.width, target.scale_factor, MIN_WINDOW_WIDTH)
        if logical_size
        else max(MIN_WINDOW_WIDTH, target.width)
    )
    height = (
        to_logical_size(target.height, target.scale_factor, MIN_WINDOW_HEIGHT)
        if logical_size
        else max(MIN_WINDOW_HEIGHT, target.height)
    )
    return DockRect(
        x=target.left,
        y=target.top,
        width=width,
        height=height,
        monitor_index=target_idx,
        strategy="work-area-maximize",
        scale_factor=target.scale_factor,
    )


def compute_dock_geometry(
    monitors: Sequence[MonitorWorkArea],
    *,
    fallback_width: int = 1080,
    fallback_height: int = 960,
    logical_size: bool = False,
) -> DockRect:
    """
    Compute target window geometry:
    1. Prefer a portrait monitor (height > width), prioritizing left-side (left < 0),
       docked strictly to the top half of rcWork.
    2. Otherwise fall back to a centered 1080x960 window clamped inside primary rcWork.

    When logical_size=True (for pywebview size APIs under 125%/150% DPI scaling),
    width and height are converted from physical monitor pixels to DIPs using GetDpiForMonitor.
    """
    if not monitors:
        return DockRect(
            x=0,
            y=0,
            width=max(MIN_WINDOW_WIDTH, fallback_width),
            height=max(MIN_WINDOW_HEIGHT, fallback_height),
            monitor_index=0,
            strategy="default-fallback",
            scale_factor=1.0,
        )

    indexed = list(enumerate(monitors))
    portrait = [(idx, m) for idx, m in indexed if m.is_portrait]

    if portrait:
        # Left-side portrait monitors (left < 0) first, then leftmost x coordinate.
        portrait.sort(key=lambda item: (0 if item[1].left < 0 else 1, item[1].left, item[1].top))
        target_idx, target = portrait[0]
        raw_w = target.width
        raw_h = target.height // 2
        width = (
            to_logical_size(raw_w, target.scale_factor, MIN_WINDOW_WIDTH)
            if logical_size
            else max(MIN_WINDOW_WIDTH, raw_w)
        )
        height = (
            to_logical_size(raw_h, target.scale_factor, MIN_WINDOW_HEIGHT)
            if logical_size
            else max(MIN_WINDOW_HEIGHT, raw_h)
        )
        return DockRect(
            x=target.left,
            y=target.top,
            width=width,
            height=height,
            monitor_index=target_idx,
            strategy="portrait-top-half",
            scale_factor=target.scale_factor,
        )

    # Single or landscape-only setup: center clamped 1080x960 inside primary rcWork.
    primary_pair = next(
        ((idx, m) for idx, m in indexed if m.is_primary),
        indexed[0],
    )
    target_idx, primary = primary_pair
    raw_w = min(fallback_width, primary.width)
    raw_h = min(fallback_height, primary.height)
    x = primary.left + max(0, (primary.width - raw_w) // 2)
    y = primary.top + max(0, (primary.height - raw_h) // 2)

    width = (
        to_logical_size(raw_w, primary.scale_factor, MIN_WINDOW_WIDTH)
        if logical_size
        else max(MIN_WINDOW_WIDTH, raw_w)
    )
    height = (
        to_logical_size(raw_h, primary.scale_factor, MIN_WINDOW_HEIGHT)
        if logical_size
        else max(MIN_WINDOW_HEIGHT, raw_h)
    )

    return DockRect(
        x=x,
        y=y,
        width=width,
        height=height,
        monitor_index=target_idx,
        strategy="primary-centered-fallback",
        scale_factor=primary.scale_factor,
    )
