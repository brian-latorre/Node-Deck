from __future__ import annotations

import logging
import os
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Optional

MAX_LOG_BYTES = 5 * 1024 * 1024  # 5 MB
LOG_BACKUP_COUNT = 3


def resolve_log_file_path(override_dir: Optional[Path] = None) -> Path:
    """Return %LOCALAPPDATA%\\NodeDeck\\logs\\nodedeck.log on Windows or XDG fallback."""
    if override_dir is not None:
        log_dir = override_dir
    elif os.name == "nt":
        local_appdata = os.environ.get("LOCALAPPDATA")
        base = Path(local_appdata) if local_appdata else Path.home() / "AppData" / "Local"
        log_dir = base / "NodeDeck" / "logs"
    else:
        log_dir = Path.home() / ".local" / "share" / "nodedeck" / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    return log_dir / "nodedeck.log"


def configure_logging(
    *,
    level: int = logging.INFO,
    console: bool = True,
    log_dir: Optional[Path] = None,
) -> Path:
    """Configure rotating file logs plus optional console output idempotently."""
    log_file = resolve_log_file_path(log_dir)
    root = logging.getLogger("nodedeck")
    root.setLevel(level)

    formatter = logging.Formatter(
        fmt="%(asctime)s | %(levelname)-7s | %(name)s | %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )

    has_file_handler = any(
        isinstance(h, RotatingFileHandler) and Path(h.baseFilename) == log_file
        for h in root.handlers
    )
    if not has_file_handler:
        file_handler = RotatingFileHandler(
            filename=str(log_file),
            maxBytes=MAX_LOG_BYTES,
            backupCount=LOG_BACKUP_COUNT,
            encoding="utf-8",
        )
        file_handler.setFormatter(formatter)
        file_handler.setLevel(level)
        root.addHandler(file_handler)

    if console:
        has_stream = any(
            type(h) is logging.StreamHandler for h in root.handlers
        )
        if not has_stream:
            stream_handler = logging.StreamHandler()
            stream_handler.setFormatter(formatter)
            stream_handler.setLevel(level)
            root.addHandler(stream_handler)

    root.propagate = False
    return log_file
