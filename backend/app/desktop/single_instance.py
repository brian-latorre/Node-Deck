from __future__ import annotations

import logging
import os
import tempfile
import urllib.error
import urllib.request
from pathlib import Path
from typing import Optional

logger = logging.getLogger("nodedeck.desktop.single_instance")

DEFAULT_MUTEX_NAME = r"Global\NodeDeck_SingleInstance_v1"
ERROR_ALREADY_EXISTS = 183


class SingleInstanceGuard:
    """Prevents multiple NodeDeck desktop instances using Win32 mutex or POSIX file lock."""

    def __init__(
        self,
        mutex_name: str = DEFAULT_MUTEX_NAME,
        lock_file: Optional[Path] = None,
    ) -> None:
        self.mutex_name = mutex_name
        self._handle: Optional[int] = None
        self._lock_fp: Optional[object] = None
        self._lock_path = lock_file or (
            Path(tempfile.gettempdir()) / f"{mutex_name.replace(chr(92), '_')}.lock"
        )
        self.acquired = False

    def acquire(self) -> bool:
        if self.acquired:
            return True

        if os.name == "nt":
            return self._acquire_windows()
        return self._acquire_posix()

    def _acquire_windows(self) -> bool:
        import ctypes
        from ctypes import wintypes

        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.CreateMutexW.argtypes = [
            wintypes.LPVOID,
            wintypes.BOOL,
            wintypes.LPCWSTR,
        ]
        kernel32.CreateMutexW.restype = wintypes.HANDLE
        kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
        kernel32.CloseHandle.restype = wintypes.BOOL

        handle = kernel32.CreateMutexW(None, False, self.mutex_name)
        last_error = ctypes.get_last_error()
        if not handle:
            logger.warning("CreateMutexW failed with error=%s", last_error)
            return False

        if last_error == ERROR_ALREADY_EXISTS:
            kernel32.CloseHandle(handle)
            return False

        self._handle = int(handle)
        self.acquired = True
        return True

    def _acquire_posix(self) -> bool:
        import fcntl

        self._lock_path.parent.mkdir(parents=True, exist_ok=True)
        fp = open(self._lock_path, "a+", encoding="utf-8")
        try:
            fcntl.flock(fp.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            fp.close()
            return False
        except OSError:
            fp.close()
            return False

        self._lock_fp = fp
        self.acquired = True
        return True

    def release(self) -> None:
        if not self.acquired:
            return

        if os.name == "nt" and self._handle is not None:
            import ctypes
            from ctypes import wintypes

            kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
            kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
            kernel32.CloseHandle.restype = wintypes.BOOL
            try:
                kernel32.CloseHandle(wintypes.HANDLE(self._handle))
            except Exception:
                pass
            self._handle = None
        elif self._lock_fp is not None:
            import fcntl

            fp = self._lock_fp
            try:
                fcntl.flock(fp.fileno(), fcntl.LOCK_UN)
            except Exception:
                pass
            try:
                fp.close()
            except Exception:
                pass
            self._lock_fp = None

        self.acquired = False

    def __enter__(self) -> "SingleInstanceGuard":
        self.acquire()
        return self

    def __exit__(self, *_: object) -> None:
        self.release()


def signal_existing_instance(
    base_url: str = "http://127.0.0.1:8765",
    timeout_seconds: float = 1.5,
) -> bool:
    """Wake and focus the already-running NodeDeck instance via local loopback API."""
    url = f"{base_url.rstrip('/')}/api/window/focus"
    req = urllib.request.Request(
        url,
        data=b"{}",
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout_seconds) as resp:
            return 200 <= resp.status < 300
    except (urllib.error.URLError, TimeoutError, OSError):
        return False
