from __future__ import annotations

import ctypes
import logging
import os
from dataclasses import dataclass
from typing import Sequence

logger = logging.getLogger("nodedeck.desktop.monitors")

DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
MONITORINFOF_PRIMARY = 0x00000001


@dataclass(frozen=True)
class MonitorWorkArea:
    """Usable screen rectangle (rcWork) excluding the Windows taskbar."""

    left: int
    top: int
    right: int
    bottom: int
    is_primary: bool = False

    @property
    def width(self) -> int:
        return max(0, self.right - self.left)

    @property
    def height(self) -> int:
        return max(0, self.bottom - self.top)

    @property
    def is_portrait(self) -> bool:
        return self.height > self.width


@dataclass(frozen=True)
class DockRect:
    x: int
    y: int
    width: int
    height: int
    monitor_index: int
    strategy: str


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


def enumerate_work_areas() -> list[MonitorWorkArea]:
    """Enumerate all connected display rcWork rectangles using Win32 APIs."""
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
            monitors.append(
                MonitorWorkArea(
                    left=int(work.left),
                    top=int(work.top),
                    right=int(work.right),
                    bottom=int(work.bottom),
                    is_primary=bool(info.dwFlags & MONITORINFOF_PRIMARY),
                )
            )
        return True

    cb = MONITORENUMPROC(_callback)
    user32.EnumDisplayMonitors(0, 0, cb, 0)
    return monitors


def compute_dock_geometry(
    monitors: Sequence[MonitorWorkArea],
    *,
    fallback_width: int = 1080,
    fallback_height: int = 960,
) -> DockRect:
    """
    Compute target window geometry:
    1. Prefer a portrait monitor (height > width), prioritizing left-side (left < 0),
       docked strictly to the top half of rcWork.
    2. Otherwise fall back to a centered 1080x960 window clamped inside primary rcWork.
    """
    if not monitors:
        return DockRect(
            x=0,
            y=0,
            width=fallback_width,
            height=fallback_height,
            monitor_index=0,
            strategy="default-fallback",
        )

    indexed = list(enumerate(monitors))
    portrait = [(idx, m) for idx, m in indexed if m.is_portrait]

    if portrait:
        # Left-side portrait monitors (left < 0) first, then leftmost x coordinate.
        portrait.sort(key=lambda item: (0 if item[1].left < 0 else 1, item[1].left, item[1].top))
        target_idx, target = portrait[0]
        return DockRect(
            x=target.left,
            y=target.top,
            width=target.width,
            height=target.height // 2,
            monitor_index=target_idx,
            strategy="portrait-top-half",
        )

    # Single or landscape-only setup: center clamped 1080x960 inside primary rcWork.
    primary_pair = next(
        ((idx, m) for idx, m in indexed if m.is_primary),
        indexed[0],
    )
    target_idx, primary = primary_pair
    width = min(fallback_width, primary.width)
    height = min(fallback_height, primary.height)
    x = primary.left + max(0, (primary.width - width) // 2)
    y = primary.top + max(0, (primary.height - height) // 2)

    return DockRect(
        x=x,
        y=y,
        width=width,
        height=height,
        monitor_index=target_idx,
        strategy="primary-centered-fallback",
    )
