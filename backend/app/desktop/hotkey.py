from __future__ import annotations

import ctypes
import logging
import os
import threading
from typing import Callable, Optional

logger = logging.getLogger("nodedeck.desktop.hotkey")

MOD_ALT = 0x0001
MOD_NOREPEAT = 0x4000
VK_Q = 0x51
WM_HOTKEY = 0x0312
WM_QUIT = 0x0012
HOTKEY_ID = 0x4E44  # 'ND'


class GlobalHotkeyListener:
    """Registers global Alt+Q via Win32 RegisterHotKey on a daemon thread (no admin needed)."""

    def __init__(self, on_trigger: Callable[[], None]) -> None:
        self._on_trigger = on_trigger
        self._thread: Optional[threading.Thread] = None
        self._win_thread_id: Optional[int] = None
        self._stop_event = threading.Event()
        self._ready_event = threading.Event()
        self.registered = False

    def start(self) -> bool:
        if os.name != "nt":
            return False
        if self._thread is not None and self._thread.is_alive():
            return self.registered

        self._stop_event.clear()
        self._ready_event.clear()
        self._thread = threading.Thread(
            target=self._run_loop,
            name="NodeDeckHotkeyThread",
            daemon=True,
        )
        self._thread.start()
        self._ready_event.wait(timeout=2.0)
        return self.registered

    def _run_loop(self) -> None:
        from ctypes import wintypes

        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32
        self._win_thread_id = int(kernel32.GetCurrentThreadId())

        if not user32.RegisterHotKey(None, HOTKEY_ID, MOD_ALT | MOD_NOREPEAT, VK_Q):
            logger.warning("No se pudo registrar el atajo global Alt+Q (ya en uso).")
            self.registered = False
            self._ready_event.set()
            return

        self.registered = True
        self._ready_event.set()
        logger.info("Atajo global Alt+Q registrado correctamente.")

        msg = wintypes.MSG()
        try:
            while not self._stop_event.is_set():
                res = user32.GetMessageW(ctypes.byref(msg), None, 0, 0)
                if res <= 0:
                    break
                if msg.message == WM_HOTKEY and msg.wParam == HOTKEY_ID:
                    try:
                        self._on_trigger()
                    except Exception:
                        logger.exception("Error ejecutando callback de Alt+Q")
                user32.TranslateMessage(ctypes.byref(msg))
                user32.DispatchMessageW(ctypes.byref(msg))
        finally:
            try:
                user32.UnregisterHotKey(None, HOTKEY_ID)
            except Exception:
                pass
            self.registered = False

    def stop(self) -> None:
        self._stop_event.set()
        if os.name == "nt" and self._win_thread_id is not None:
            try:
                ctypes.windll.user32.PostThreadMessageW(
                    self._win_thread_id, WM_QUIT, 0, 0
                )
            except Exception:
                pass
        if self._thread is not None:
            self._thread.join(timeout=2.0)
            self._thread = None
