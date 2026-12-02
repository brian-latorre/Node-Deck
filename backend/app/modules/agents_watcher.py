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

# Minimum sustained CPU% for a host process tree to be treated as actively executing an agent
HOST_ACTIVE_CPU_THRESHOLD = 15.0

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

IGNORED_FILE_NAMES = {
    "nodedeck.db",
    "nodedeck.db-wal",
    "nodedeck.db-shm",
    "nodedeck.db-journal",
    "launcher_debug.log",
    "desktop.log",
}


def should_ignore_watch_path(path_str: str) -> bool:
    """Returns True for NodeDeck internal DB/log files and noisy VCS/build directories."""
    if not path_str:
        return True
    normalized = path_str.replace("\\", "/")
    parts = [part for part in normalized.split("/") if part]
    if not parts:
        return True

    filename = parts[-1].lower()
    if filename in IGNORED_FILE_NAMES:
        return True
    if filename.endswith((".db-wal", ".db-shm", ".db-journal", ".tmp")):
        return True

    lower_parts = {p.lower() for p in parts[:-1]}
    if lower_parts & IGNORED_DIR_PARTS:
        return True
    return False


def group_detected_processes(raw_processes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """
    Groups Electron/Chromium multi-process host trees (e.g. 12 Antigravity renderer/GPU/utility
    sub-processes) into 1 single Host Node while keeping distinct MCP server processes intact.
    """
    hosts_by_key: dict[str, dict[str, Any]] = {}
    mcp_nodes: list[dict[str, Any]] = []

    for item in raw_processes:
        kind = item.get("kind")
        if kind != "host":
            mcp_nodes.append(item)
            continue

        group_key = str(item.get("hostKey") or item.get("name") or "host").lower()
        existing = hosts_by_key.get(group_key)
        ram_mb = int(item.get("ramMb", 0))
        cpu_pct = float(item.get("cpuPercent", 0.0))
        elapsed = int(item.get("elapsedSeconds", 0))
        pid = int(item.get("pid", 0))
        is_helper = bool(item.get("isElectronHelper", False))

        if existing is None:
            hosts_by_key[group_key] = {
                "id": f"host-{group_key}",
                "name": str(item["name"]),
                "hostKey": group_key,
                "kind": "host",
                "model": "HOST",
                "pid": pid,
                "ramMb": ram_mb,
                "cpuPercent": cpu_pct,
                "elapsedSeconds": elapsed,
                "subprocessCount": 1,
                "hasRootProcess": not is_helper,
                "currentTarget": str(item.get("currentTarget") or item["name"]),
                "tokens": 0,
            }
        else:
            existing["subprocessCount"] += 1
            existing["ramMb"] += ram_mb
            existing["cpuPercent"] = round(existing["cpuPercent"] + cpu_pct, 1)
            existing["elapsedSeconds"] = max(existing["elapsedSeconds"], elapsed)
            # Prefer non-helper main process PID/cmdline as representative
            if not is_helper and not existing["hasRootProcess"]:
                existing["pid"] = pid
                existing["currentTarget"] = str(item.get("currentTarget") or existing["currentTarget"])
                existing["hasRootProcess"] = True

    grouped_hosts: list[dict[str, Any]] = []
    has_live_mcps = len(mcp_nodes) > 0
    for host in hosts_by_key.values():
        count = int(host["subprocessCount"])
        total_ram = int(host["ramMb"])
        cpu_total = float(host["cpuPercent"])
        is_executing = has_live_mcps or cpu_total >= HOST_ACTIVE_CPU_THRESHOLD

        if count > 1:
            role = f"{count} subprocesos · {total_ram} MB"
        else:
            role = f"Host local · {total_ram} MB"

        grouped_hosts.append(
            {
                "id": host["id"],
                "name": host["name"],
                "role": role,
                "model": "HOST",
                "kind": "host",
                "status": "running" if is_executing else "idle",
                "progress": 100 if is_executing else 0,
                "tokens": 0,
                "pid": host["pid"],
                "ramMb": total_ram,
                "cpuPercent": round(cpu_total, 1),
                "subprocessCount": count,
                "elapsedSeconds": host["elapsedSeconds"],
                "currentTarget": host["currentTarget"],
                "isExecuting": is_executing,
            }
        )

    grouped_hosts.sort(key=lambda item: -int(item["ramMb"]))
    mcp_nodes.sort(key=lambda item: -int(item["ramMb"]))
    return (grouped_hosts + mcp_nodes)[:12]


def compute_active_agents_count(grouped_nodes: list[dict[str, Any]]) -> int:
    """
    Counts truly active agents: live MCP server processes PLUS hosts with active execution
    (CPU burst >= 15%), NEVER an idle IDE/Electron window sitting open.
    """
    mcp_count = sum(1 for n in grouped_nodes if n.get("kind") == "mcp")
    if mcp_count > 0:
        return mcp_count
    busy_hosts = sum(
        1
        for n in grouped_nodes
        if n.get("kind") == "host" and float(n.get("cpuPercent", 0.0)) >= HOST_ACTIVE_CPU_THRESHOLD
    )
    return busy_hosts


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
        if should_ignore_watch_path(path_str):
            return

        p = Path(path_str)
        entry = {
            "id": f"file-{int(time.time() * 1000)}-{len(self._sink)}",
            "timestamp": datetime.now().strftime("%H:%M:%S"),
            "actor": "FS Watcher",
            "action": "Archivo modificado",
            "filePath": str(p.name if len(path_str) > 70 else path_str),
        }
        if self._sink and self._sink[0].get("filePath") == entry["filePath"]:
            self._sink[0] = entry
        else:
            self._sink.appendleft(entry)


class AgentsWatcher:
    """Read-only psutil + watchdog observer grouping Electron hosts & isolating real MCP/agent execution."""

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
        if (
            low_name.startswith("uvx")
            or low_name.startswith("npx")
            or "uvx" in low_cmd
            or "npx" in low_cmd
        ) and "mcp" in low_cmd:
            return {
                "kind": "mcp",
                "label": self._friendly_mcp_label(name, cmdline_list, cwd),
                "role": "Runner MCP (uvx/npx)",
            }

        # 4. Check AI host processes (Electron/Chromium trees will be grouped into 1 Host Node)
        for marker in HOST_PROCESS_MARKERS:
            if (
                marker in low_name
                or f"/{marker}" in low_cmd
                or f"\\{marker}" in low_cmd
            ):
                is_helper = any(
                    flag in low_cmd
                    for flag in ("--type=renderer", "--type=gpu-process", "--type=utility", "--type=crashpad")
                )
                return {
                    "kind": "host",
                    "hostKey": marker,
                    "label": marker.capitalize(),
                    "role": "Host IA",
                    "isElectronHelper": is_helper,
                }

        # 5. Check custom patterns defined in conflict-free nodedeck.local.json
        extra_patterns = (
            getattr(self.settings, "agent_process_patterns", None)
            if self.settings is not None
            else None
        )
        if isinstance(extra_patterns, list):
            for raw_pattern in extra_patterns:
                pat = str(raw_pattern).strip().lower()
                if pat and (pat in low_name or pat in low_cmd):
                    return {
                        "kind": "mcp",
                        "label": str(raw_pattern).strip(),
                        "role": "Agente local (nodedeck.local.json)",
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
        """Scans local processes read-only via psutil and groups Electron/Chromium host trees."""
        mcp_dir_lower = ""
        if self.settings is not None and self.settings.mcp_directory is not None:
            mcp_dir_lower = str(self.settings.mcp_directory).lower()

        now = time.time()
        raw_detected: list[dict[str, Any]] = []

        try:
            for proc in psutil.process_iter(
                attrs=["pid", "ppid", "name", "cmdline", "cwd", "create_time", "memory_info", "cpu_percent"]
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
                cpu_pct = round(float(info.get("cpu_percent") or 0.0), 1)
                target_preview = " ".join(cmdline_list)[:90] or name

                raw_detected.append(
                    {
                        "id": f"proc-{pid}",
                        "name": match["label"],
                        "hostKey": match.get("hostKey"),
                        "isElectronHelper": match.get("isElectronHelper", False),
                        "role": match["role"],
                        "model": match["kind"].upper(),
                        "kind": match["kind"],
                        "status": "running",
                        "progress": 100,
                        "tokens": 0,
                        "pid": pid,
                        "ramMb": ram_mb,
                        "cpuPercent": cpu_pct,
                        "elapsedSeconds": elapsed,
                        "currentTarget": target_preview,
                    }
                )
        except (psutil.Error, OSError):
            return []

        return group_detected_processes(raw_detected)

    def detect_active_agents_count(self) -> int:
        if self._override_active_count is not None:
            return max(0, int(self._override_active_count))
        return compute_active_agents_count(self.scan_live_processes())

    def get_state(self) -> dict[str, Any]:
        live_nodes = self.scan_live_processes()
        active_count = (
            max(0, int(self._override_active_count))
            if self._override_active_count is not None
            else compute_active_agents_count(live_nodes)
        )
        now_label = datetime.now().strftime("%H:%M:%S")
        is_running = active_count > 0

        hosts = [n for n in live_nodes if n.get("kind") == "host"]
        mcps = [n for n in live_nodes if n.get("kind") == "mcp"]
        primary_host = (
            hosts[0]["name"] if hosts else ("MCP Local" if mcps else "Sin host activo")
        )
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
                    "id": f"live-{node['id']}",
                    "timestamp": now_label,
                    "actor": str(node["name"]),
                    "action": (
                        f"{node['subprocessCount']} subprocesos · {node['ramMb']} MB"
                        if node.get("subprocessCount", 1) > 1
                        else f"PID {node['pid']} · {node['ramMb']} MB"
                    ),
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
                    else (
                        f"{len(hosts)} host en espera · 0 MCP activos"
                        if hosts
                        else "Sin procesos activos"
                    )
                ),
                "strategy": "psutil agrupado + watchdog",
                "activeForks": len(mcps) or active_count,
                "updatedAt": now_label,
            },
            "subagents": live_nodes,
            "advisorFeed": [
                {
                    "id": "adv-live-status",
                    "severity": "warn" if is_running else "ok",
                    "title": (
                        f"{active_count} activos"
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
