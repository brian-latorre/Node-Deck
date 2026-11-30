from __future__ import annotations

import logging
import os
import time
from collections import deque
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

import psutil
from watchdog.events import FileSystemEvent, FileSystemEventHandler
from watchdog.observers import Observer

from app.config import Settings

logger = logging.getLogger("nodedeck.agents_watcher")

HOST_PROCESS_MARKERS = (
    "claude",
    "codex",
    "aider",
    "opencode",
    "cursor-agent",
    "antigravity",
)

MCP_CMDLINE_MARKERS = (
    "blender-mcp",
    "blender_mcp",
    "fastmcp",
    "modelcontextprotocol",
    "mcp-server",
    "mcp_server",
    "\\mcps\\",
    "/mcps/",
    "\\msps\\",
    "/msps/",
)

IGNORED_DIR_PARTS = {
    ".git",
    "node_modules",
    "__pycache__",
    ".venv",
    "venv",
    "dist",
    "build",
    ".next",
    ".pytest_cache",
}


class _RecentFilesHandler(FileSystemEventHandler):
    def __init__(self, sink: deque[dict[str, str]]) -> None:
        self._sink = sink

    def on_modified(self, event: FileSystemEvent) -> None:
        if event.is_directory:
            return
        self._record(str(event.src_path))

    def on_created(self, event: FileSystemEvent) -> None:
        if event.is_directory:
            return
        self._record(str(event.src_path))

    def _record(self, path_str: str) -> None:
        try:
            parts = set(Path(path_str).parts)
        except OSError:
            return
        if parts & IGNORED_DIR_PARTS:
            return

        p = Path(path_str)
        entry = {
            "id": f"file-{int(time.time() * 1000)}-{len(self._sink)}",
            "timestamp": datetime.now().strftime("%H:%M:%S"),
            "actor": "FS Watcher",
            "action": "Archivo modificado",
            "filePath": str(p.name if len(path_str) > 70 else path_str),
        }
        # Deduplicate consecutive identical file edits
        if self._sink and self._sink[0].get("filePath") == entry["filePath"]:
            self._sink[0] = entry
        else:
            self._sink.appendleft(entry)


class AgentsWatcher:
    """Read-only psutil + watchdog observer for live AI hosts, MCP servers, and recent file edits."""

    def __init__(self, settings: Optional[Settings] = None) -> None:
        self.settings = settings
        self._override_active_count: Optional[int] = None
        self._session_id = "local-live"
        self._recent_files: deque[dict[str, str]] = deque(maxlen=20)
        self._observer: Optional[Observer] = None
        self._watched_roots: list[str] = []

    def set_override_count(self, count: Optional[int]) -> None:
        self._override_active_count = count

    def start_file_watcher(self) -> None:
        self.stop_file_watcher()
        if self.settings is None:
            return

        observer = Observer()
        handler = _RecentFilesHandler(self._recent_files)
        watched: list[str] = []

        for root in self.settings.resolved_scan_roots():
            if root.exists() and root.is_dir():
                try:
                    observer.schedule(handler, str(root), recursive=True)
                    watched.append(str(root))
                except OSError as exc:
                    logger.debug("No se pudo observar %s: %s", root, exc)

        if watched:
            observer.daemon = True
            observer.start()
            self._observer = observer
            self._watched_roots = watched

    def stop_file_watcher(self) -> None:
        if self._observer is not None:
            try:
                self._observer.stop()
                self._observer.join(timeout=2.0)
            except Exception:
                pass
            self._observer = None

    def _classify_process(
        self,
        *,
        pid: int,
        name: str,
        cmdline_list: list[str],
        cwd: str,
        mcp_dir_lower: str,
    ) -> Optional[dict[str, Any]]:
        if pid == os.getpid():
            return None

        low_name = name.lower()
        cmdline_joined = " ".join(cmdline_list)
        low_cmd = cmdline_joined.lower()
        low_cwd = cwd.lower()

        # Avoid counting NodeDeck's own desktop/uvicorn process
        if "run_desktop.py" in low_cmd or "app.main:app" in low_cmd:
            return None

        # 1. Check MCP directory reference (C:\Dev\Tools\mcps or msps)
        if mcp_dir_lower and (mcp_dir_lower in low_cmd or mcp_dir_lower in low_cwd):
            return {
                "kind": "mcp",
                "label": self._friendly_mcp_label(name, cmdline_list, cwd),
                "role": "Servidor MCP local",
            }

        # 2. Check explicit MCP runner / Blender MCP markers
        if any(marker in low_cmd or marker in low_name for marker in MCP_CMDLINE_MARKERS):
            return {
                "kind": "mcp",
                "label": self._friendly_mcp_label(name, cmdline_list, cwd),
                "role": "Servidor MCP activo",
            }

        # 3. Check uvx / npx launching an MCP package
        if (low_name.startswith("uvx") or low_name.startswith("npx") or "uvx" in low_cmd or "npx" in low_cmd) and "mcp" in low_cmd:
            return {
                "kind": "mcp",
                "label": self._friendly_mcp_label(name, cmdline_list, cwd),
                "role": "Runner MCP (uvx/npx)",
            }

        # 4. Check AI host processes
        for marker in HOST_PROCESS_MARKERS:
            if (
                marker in low_name
                or f"/{marker}" in low_cmd
                or f"\\{marker}" in low_cmd
            ):
                return {
                    "kind": "host",
                    "label": marker.capitalize(),
                    "role": "Host IA activo",
                }

        return None

    @staticmethod
    def _friendly_mcp_label(name: str, cmdline: list[str], cwd: str) -> str:
        joined = " ".join(cmdline).lower()
        if "blender" in joined:
            return "Blender MCP"
        for token in reversed(cmdline):
            low = token.lower()
            if "mcp" in low and not low.startswith("-"):
                cleaned = Path(token).stem if ("/" in token or "\\" in token) else token
                if cleaned and cleaned not in ("mcp", "fastmcp"):
                    return cleaned
        if cwd:
            folder = Path(cwd).name
            if folder:
                return folder
        return Path(name).stem or "MCP Server"

    def scan_live_processes(self) -> list[dict[str, Any]]:
        """Scans local processes read-only via psutil for active AI hosts and MCP servers."""
        mcp_dir_lower = ""
        if self.settings is not None and self.settings.mcp_directory is not None:
            mcp_dir_lower = str(self.settings.mcp_directory).lower()

        now = time.time()
        detected: list[dict[str, Any]] = []

        try:
            for proc in psutil.process_iter(
                attrs=["pid", "name", "cmdline", "cwd", "create_time", "memory_info"]
            ):
                info = proc.info
                pid = int(info.get("pid") or 0)
                name = str(info.get("name") or "")
                cmdline_raw = info.get("cmdline") or []
                cmdline_list = [str(c) for c in cmdline_raw]
                cwd = str(info.get("cwd") or "")

                match = self._classify_process(
                    pid=pid,
                    name=name,
                    cmdline_list=cmdline_list,
                    cwd=cwd,
                    mcp_dir_lower=mcp_dir_lower,
                )
                if match is None:
                    continue

                mem_info = info.get("memory_info")
                ram_mb = int(mem_info.rss / (1024 * 1024)) if mem_info is not None else 0
                create_time = info.get("create_time")
                elapsed = max(0, int(now - float(create_time))) if create_time else 0

                target_preview = " ".join(cmdline_list)[:90] or name
                detected.append(
                    {
                        "id": f"proc-{pid}",
                        "name": match["label"],
                        "role": match["role"],
                        "model": match["kind"].upper(),
                        "kind": match["kind"],
                        "status": "running",
                        "progress": 100,
                        "tokens": 0,
                        "pid": pid,
                        "ramMb": ram_mb,
                        "elapsedSeconds": elapsed,
                        "currentTarget": target_preview,
                    }
                )
        except (psutil.Error, OSError):
            return []

        # Sort hosts first, then MCP servers by RAM descending
        detected.sort(key=lambda item: (0 if item["kind"] == "host" else 1, -item["ramMb"]))
        return detected[:12]

    def detect_active_agents_count(self) -> int:
        if self._override_active_count is not None:
            return max(0, int(self._override_active_count))
        return len(self.scan_live_processes())

    def get_state(self) -> dict[str, Any]:
        live_nodes = (
            [] if self._override_active_count == 0 else self.scan_live_processes()
        )
        active_count = (
            max(0, int(self._override_active_count))
            if self._override_active_count is not None
            else len(live_nodes)
        )
        now_label = datetime.now().strftime("%H:%M:%S")
        is_running = active_count > 0

        hosts = [n for n in live_nodes if n.get("kind") == "host"]
        mcps = [n for n in live_nodes if n.get("kind") == "mcp"]
        primary_host = hosts[0]["name"] if hosts else ("MCP Local" if mcps else "Sin host activo")
        max_elapsed = max((int(n.get("elapsedSeconds", 0)) for n in live_nodes), default=0)

        monitored_paths: list[str] = []
        if self.settings is not None:
            if self.settings.mcp_directory is not None:
                monitored_paths.append(str(self.settings.mcp_directory))
            monitored_paths.extend(str(r) for r in self.settings.scan_roots)

        recent_timeline = list(self._recent_files)
        if live_nodes and not recent_timeline:
            recent_timeline = [
                {
                    "id": f"live-{node['pid']}",
                    "timestamp": now_label,
                    "actor": str(node["name"]),
                    "action": f"PID {node['pid']} · {node['ramMb']} MB",
                    "filePath": str(node["currentTarget"]),
                }
                for node in live_nodes[:6]
            ]

        return {
            "sessionId": self._session_id,
            "status": "running" if is_running else "idle",
            "model": primary_host,
            "effortLevel": "Medio",
            "elapsedSeconds": max_elapsed,
            "filesTouched": len(self._recent_files),
            "activeAgentsCount": active_count,
            "monitoredPaths": monitored_paths,
            "monitoredPatterns": list(HOST_PROCESS_MARKERS) + ["blender-mcp", "fastmcp", "uvx/npx mcp"],
            "routing": {
                "id": "route-live",
                "summary": (
                    f"{len(hosts)} host · {len(mcps)} MCP activos"
                    if is_running
                    else "Sin procesos activos"
                ),
                "strategy": "psutil + watchdog",
                "activeForks": len(mcps) or active_count,
                "updatedAt": now_label,
            },
            "subagents": live_nodes,
            "advisorFeed": [
                {
                    "id": "adv-live-status",
                    "severity": "warn" if is_running else "ok",
                    "title": (
                        f"{active_count} procesos activos"
                        if is_running
                        else "Entorno libre"
                    ),
                    "detail": (
                        "Reinicio MCP retenido"
                        if is_running
                        else "Listo para reiniciar cliente MCP"
                    ),
                    "timestamp": now_label,
                }
            ],
            "timeline": recent_timeline,
        }
