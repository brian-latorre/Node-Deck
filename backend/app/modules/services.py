from __future__ import annotations

import asyncio
import json
import os
import re
import shlex
import subprocess
import sys
import time
import unicodedata
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Literal, Optional

import psutil
from watchdog.events import FileSystemEvent, FileSystemEventHandler
from watchdog.observers import Observer

from app.config import Settings
from app.core.database import Database
from app.core.event_bus import EventBus

CREATE_NO_WINDOW = 0x08000000
ServicePolicy = Literal["ephemeral", "on-demand", "persistent"]


def slugify_service_id(name: str) -> str:
    normalized = (
        unicodedata.normalize("NFD", name.lower())
        .encode("ascii", "ignore")
        .decode("ascii")
    )
    slug = re.sub(r"[^a-z0-9]+", "-", normalized).strip("-")
    return slug or "custom-service"


def _timestamp_hhmmss() -> str:
    return datetime.now().strftime("%H:%M:%S")


def _split_command_safely(command: str) -> list[str]:
    """Parse command string into argv without shell=True."""
    argv = shlex.split(command, posix=(os.name != "nt"))
    if not argv:
        raise ValueError("El comando no puede estar vacío.")
    # On Windows, shlex(posix=False) retains surrounding double quotes on arguments.
    if os.name == "nt":
        cleaned: list[str] = []
        for token in argv:
            if len(token) >= 2 and token[0] == token[-1] and token[0] in ("'", '"'):
                cleaned.append(token[1:-1])
            else:
                cleaned.append(token)
        argv = cleaned

    if argv[0] in ("python", "python3"):
        argv[0] = sys.executable
    return argv


@dataclass
class ServiceRecord:
    id: str
    name: str
    command: str
    cwd: str
    auto_start: bool = False
    policy: ServicePolicy = "on-demand"
    idle_ttl_seconds: int = 300
    source: str = "manual"
    manifest_path: Optional[str] = None
    status: str = "STOPPED"
    pid: Optional[int] = None
    started_at: Optional[float] = None
    last_activity_at: float = field(default_factory=time.monotonic)
    logs: deque[str] = field(default_factory=lambda: deque(maxlen=200))
    process: Optional[asyncio.subprocess.Process] = field(default=None, repr=False)
    reader_task: Optional[asyncio.Task[None]] = field(default=None, repr=False)
    waiter_task: Optional[asyncio.Task[None]] = field(default=None, repr=False)


class _ManifestWatchHandler(FileSystemEventHandler):
    """Hot-reloads nodedeck.manifest.json changes onto the asyncio loop."""

    def __init__(
        self,
        loop: asyncio.AbstractEventLoop,
        manager: "ServiceManager",
    ) -> None:
        super().__init__()
        self._loop = loop
        self._manager = manager

    def _maybe_reload(self, src_path: str) -> None:
        if Path(src_path).name == "nodedeck.manifest.json":
            self._loop.call_soon_threadsafe(
                asyncio.create_task,
                self._manager.ingest_manifest_file(Path(src_path)),
            )

    def on_created(self, event: FileSystemEvent) -> None:
        if not event.is_directory:
            self._maybe_reload(str(event.src_path))

    def on_modified(self, event: FileSystemEvent) -> None:
        if not event.is_directory:
            self._maybe_reload(str(event.src_path))


class ServiceManager:
    """Manages local Windows/POSIX daemons, ring-buffer logs, TTLs, and manifests."""

    def __init__(
        self,
        *,
        settings: Settings,
        db: Database,
        event_bus: EventBus,
    ) -> None:
        self.settings = settings
        self.db = db
        self.event_bus = event_bus
        self._services: dict[str, ServiceRecord] = {}
        self._observer: Optional[Observer] = None
        self._ttl_task: Optional[asyncio.Task[None]] = None

    async def initialize(self) -> None:
        rows = await self.db.fetchall("SELECT * FROM services ORDER BY name ASC")
        for row in rows:
            policy_raw = str(row.get("policy", "on-demand"))
            policy: ServicePolicy = (
                policy_raw
                if policy_raw in ("ephemeral", "on-demand", "persistent")
                else "on-demand"
            )
            record = ServiceRecord(
                id=str(row["id"]),
                name=str(row["name"]),
                command=str(row["command"]),
                cwd=str(row["cwd"]),
                auto_start=bool(row["auto_start"]),
                policy=policy,
                idle_ttl_seconds=int(row.get("idle_ttl_seconds", 300)),
                source=str(row.get("source", "manual")),
                manifest_path=row.get("manifest_path"),
            )
            self._services[record.id] = record

        self._ttl_task = asyncio.create_task(self._ephemeral_ttl_loop())

    def start_manifest_watcher(self) -> None:
        if self._observer is not None:
            return
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return

        existing_roots = [
            root for root in self.settings.resolved_scan_roots() if root.exists()
        ]
        if not existing_roots:
            return

        observer = Observer()
        handler = _ManifestWatchHandler(loop, self)
        for root in existing_roots:
            try:
                observer.schedule(handler, str(root), recursive=True)
            except OSError:
                continue
        observer.daemon = True
        observer.start()
        self._observer = observer

    async def shutdown(self) -> None:
        # 1. Cleanly terminate running child process trees (ephemeral services first)
        # so zero orphan background processes remain on exit.
        running_items = [
            (svc_id, rec)
            for svc_id, rec in self._services.items()
            if rec.process is not None and rec.process.returncode is None
        ]
        running_items.sort(key=lambda item: 0 if item[1].policy == "ephemeral" else 1)
        for svc_id, _ in running_items:
            try:
                await asyncio.wait_for(self.stop_service(svc_id), timeout=6.0)
            except asyncio.TimeoutError:
                rec = self._services.get(svc_id)
                if rec is not None and rec.pid is not None:
                    self._kill_process_tree(rec.pid)

        # 2. Cancel TTL monitor loop and stop watchdog manifest observers cleanly.
        if self._ttl_task is not None:
            self._ttl_task.cancel()
            try:
                await asyncio.wait_for(self._ttl_task, timeout=2.0)
            except (asyncio.CancelledError, asyncio.TimeoutError):
                pass
            self._ttl_task = None

        if self._observer is not None:
            self._observer.stop()
            self._observer.join(timeout=2.0)
            self._observer = None

    async def _ephemeral_ttl_loop(self) -> None:
        while True:
            await asyncio.sleep(15)
            now = time.monotonic()
            for svc_id, rec in list(self._services.items()):
                if (
                    rec.policy == "ephemeral"
                    and rec.status == "RUNNING"
                    and (now - rec.last_activity_at) >= rec.idle_ttl_seconds
                ):
                    rec.logs.append(
                        f"[{_timestamp_hhmmss()}] TTL expirado ({rec.idle_ttl_seconds}s). Deteniendo servicio efímero."
                    )
                    await self.stop_service(svc_id)

    async def ingest_manifest_file(self, manifest_path: Path) -> list[dict[str, Any]]:
        """Loads services declared in a nodedeck.manifest.json file."""
        if not manifest_path.exists() or not manifest_path.is_file():
            return []
        try:
            raw = json.loads(manifest_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return []

        entries = raw.get("services") if isinstance(raw, dict) else None
        if not isinstance(entries, list):
            return []

        loaded: list[dict[str, Any]] = []
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            name = str(entry.get("name", "")).strip()
            command = str(entry.get("command", "")).strip()
            if not name or not command:
                continue
            cwd = str(entry.get("cwd") or manifest_path.parent).strip()
            svc_id = str(entry.get("id") or slugify_service_id(name)).strip()
            auto_start = bool(entry.get("autoStart", False))
            policy_raw = str(entry.get("policy", "on-demand"))
            policy: ServicePolicy = (
                policy_raw
                if policy_raw in ("ephemeral", "on-demand", "persistent")
                else "on-demand"
            )
            idle_ttl = int(entry.get("idleTtlSeconds", 300))

            existing = self._services.get(svc_id)
            if existing is None:
                record = ServiceRecord(
                    id=svc_id,
                    name=name,
                    command=command,
                    cwd=cwd,
                    auto_start=auto_start,
                    policy=policy,
                    idle_ttl_seconds=idle_ttl,
                    source="manifest",
                    manifest_path=str(manifest_path),
                )
                record.logs.append(
                    f"[{_timestamp_hhmmss()}] Descubierto en {manifest_path.name}"
                )
                self._services[svc_id] = record
            else:
                existing.name = name
                existing.command = command
                existing.cwd = cwd
                existing.auto_start = auto_start
                existing.policy = policy
                existing.idle_ttl_seconds = idle_ttl
                existing.manifest_path = str(manifest_path)

            await self._persist_record(self._services[svc_id])
            serialized = self.serialize_service(self._services[svc_id])
            loaded.append(serialized)

        if loaded:
            await self.event_bus.publish(
                "service_updated",
                {"services": self.list_services()},
            )
        return loaded

    async def _persist_record(self, rec: ServiceRecord) -> None:
        await self.db.execute(
            """
            INSERT INTO services
                (id, name, command, cwd, auto_start, policy, idle_ttl_seconds, source, manifest_path)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                command = excluded.command,
                cwd = excluded.cwd,
                auto_start = excluded.auto_start,
                policy = excluded.policy,
                idle_ttl_seconds = excluded.idle_ttl_seconds,
                source = excluded.source,
                manifest_path = excluded.manifest_path
            """,
            (
                rec.id,
                rec.name,
                rec.command,
                rec.cwd,
                1 if rec.auto_start else 0,
                rec.policy,
                rec.idle_ttl_seconds,
                rec.source,
                rec.manifest_path,
            ),
        )

    async def register_service(
        self,
        *,
        name: str,
        command: str,
        cwd: str,
        auto_start: bool = False,
        policy: ServicePolicy = "on-demand",
        idle_ttl_seconds: int = 300,
    ) -> dict[str, Any]:
        clean_name = name.strip()
        clean_cmd = command.strip()
        clean_cwd = cwd.strip()
        if not clean_name or not clean_cmd or not clean_cwd:
            raise ValueError("name, command y cwd son obligatorios.")

        base_id = slugify_service_id(clean_name)
        svc_id = base_id
        suffix = 2
        while svc_id in self._services:
            svc_id = f"{base_id}-{suffix}"
            suffix += 1

        record = ServiceRecord(
            id=svc_id,
            name=clean_name,
            command=clean_cmd,
            cwd=clean_cwd,
            auto_start=auto_start,
            policy=policy,
            idle_ttl_seconds=max(30, int(idle_ttl_seconds)),
            source="manual",
        )
        record.logs.append(
            f"[{_timestamp_hhmmss()}] Registrado en nodedeck.manifest.json"
        )
        self._services[svc_id] = record
        await self._persist_record(record)

        if auto_start:
            return await self.start_service(svc_id)

        serialized = self.serialize_service(record)
        await self.event_bus.publish("service_updated", {"services": self.list_services()})
        return serialized

    async def delete_service(self, service_id: str) -> dict[str, Any]:
        rec = self._services.get(service_id)
        if rec is None:
            raise KeyError(f"Servicio no encontrado: {service_id}")
        if rec.process is not None and rec.process.returncode is None:
            await self.stop_service(service_id)
        self._services.pop(service_id, None)
        await self.db.execute("DELETE FROM services WHERE id = ?", (service_id,))
        await self.event_bus.publish("service_updated", {"services": self.list_services()})
        return {"ok": True, "message": f"Servicio {rec.name} eliminado."}

    async def start_service(self, service_id: str) -> dict[str, Any]:
        rec = self._services.get(service_id)
        if rec is None:
            raise KeyError(f"Servicio no encontrado: {service_id}")

        if rec.process is not None and rec.process.returncode is None:
            rec.last_activity_at = time.monotonic()
            return self.serialize_service(rec)

        cwd_path = Path(rec.cwd)
        if not cwd_path.exists() or not cwd_path.is_dir():
            rec.status = "ERROR"
            rec.logs.append(f"[{_timestamp_hhmmss()}] Directorio inexistente: {rec.cwd}")
            await self.event_bus.publish("service_updated", {"services": self.list_services()})
            return self.serialize_service(rec)

        argv = _split_command_safely(rec.command)
        creationflags = CREATE_NO_WINDOW if os.name == "nt" else 0

        env = os.environ.copy()
        env["PYTHONUNBUFFERED"] = "1"

        try:
            proc = await asyncio.create_subprocess_exec(
                *argv,
                cwd=str(cwd_path),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT,
                creationflags=creationflags,
                env=env,
            )
        except OSError as exc:
            rec.status = "ERROR"
            rec.pid = None
            rec.logs.append(f"[{_timestamp_hhmmss()}] Error al iniciar: {exc}")
            await self.event_bus.publish("service_updated", {"services": self.list_services()})
            return self.serialize_service(rec)

        rec.process = proc
        rec.pid = proc.pid
        rec.status = "RUNNING"
        rec.started_at = time.monotonic()
        rec.last_activity_at = rec.started_at
        rec.logs.append(f"[{_timestamp_hhmmss()}] Proceso iniciado (PID {proc.pid})")

        rec.reader_task = asyncio.create_task(self._consume_output(rec, proc))
        rec.waiter_task = asyncio.create_task(self._watch_exit(rec, proc))

        serialized = self.serialize_service(rec)
        await self.event_bus.publish("service_updated", {"services": self.list_services()})
        return serialized

    async def _consume_output(
        self, rec: ServiceRecord, proc: asyncio.subprocess.Process
    ) -> None:
        if proc.stdout is None:
            return
        try:
            while True:
                line = await proc.stdout.readline()
                if not line:
                    break
                decoded = line.decode("utf-8", errors="replace").rstrip("\r\n")
                if decoded:
                    rec.logs.append(f"[{_timestamp_hhmmss()}] {decoded}")
                    rec.last_activity_at = time.monotonic()
        except asyncio.CancelledError:
            return

    async def _watch_exit(
        self, rec: ServiceRecord, proc: asyncio.subprocess.Process
    ) -> None:
        try:
            code = await proc.wait()
        except asyncio.CancelledError:
            return

        if rec.process is proc:
            rec.process = None
            rec.pid = None
            rec.started_at = None
            if rec.status == "RUNNING":
                rec.status = "STOPPED" if code == 0 else "ERROR"
                rec.logs.append(
                    f"[{_timestamp_hhmmss()}] Proceso finalizado (exit={code})"
                )
                await self.event_bus.publish(
                    "service_updated",
                    {"services": self.list_services()},
                )

    async def stop_service(self, service_id: str) -> dict[str, Any]:
        rec = self._services.get(service_id)
        if rec is None:
            raise KeyError(f"Servicio no encontrado: {service_id}")

        proc = rec.process
        rec.status = "STOPPED"

        if proc is not None and proc.returncode is None:
            self._terminate_process_tree(proc.pid)
            try:
                await asyncio.wait_for(proc.wait(), timeout=3.0)
            except asyncio.TimeoutError:
                self._kill_process_tree(proc.pid)
                try:
                    await asyncio.wait_for(proc.wait(), timeout=2.0)
                except asyncio.TimeoutError:
                    pass

        for task in (rec.reader_task, rec.waiter_task):
            if task is not None and not task.done():
                task.cancel()
                try:
                    await task
                except asyncio.CancelledError:
                    pass

        rec.reader_task = None
        rec.waiter_task = None
        rec.process = None
        rec.pid = None
        rec.started_at = None
        rec.logs.append(f"[{_timestamp_hhmmss()}] Proceso detenido")

        serialized = self.serialize_service(rec)
        await self.event_bus.publish("service_updated", {"services": self.list_services()})
        return serialized

    async def restart_service(self, service_id: str) -> dict[str, Any]:
        await self.stop_service(service_id)
        return await self.start_service(service_id)

    @staticmethod
    def _terminate_process_tree(pid: Optional[int]) -> None:
        if pid is None:
            return
        try:
            parent = psutil.Process(pid)
            for child in parent.children(recursive=True):
                try:
                    child.terminate()
                except psutil.Error:
                    pass
            parent.terminate()
        except psutil.Error:
            pass

    @staticmethod
    def _kill_process_tree(pid: Optional[int]) -> None:
        if pid is None:
            return
        try:
            parent = psutil.Process(pid)
            for child in parent.children(recursive=True):
                try:
                    child.kill()
                except psutil.Error:
                    pass
            parent.kill()
        except psutil.Error:
            pass

    def get_service_logs(
        self, service_id: str, lines: int = 30
    ) -> dict[str, Any]:
        rec = self._services.get(service_id)
        if rec is None:
            raise KeyError(f"Servicio no encontrado: {service_id}")
        clamped = max(1, min(80, int(lines)))
        return {
            "serviceId": rec.id,
            "status": rec.status,
            "lines": list(rec.logs)[-clamped:],
        }

    def serialize_service(self, rec: ServiceRecord) -> dict[str, Any]:
        cpu_percent = 0.0
        ram_mb = 0
        uptime_seconds = 0

        if rec.status == "RUNNING" and rec.pid is not None:
            try:
                proc = psutil.Process(rec.pid)
                cpu_percent = round(float(proc.cpu_percent(interval=None)), 1)
                ram_mb = int(proc.memory_info().rss / (1024 * 1024))
            except psutil.Error:
                pass
            if rec.started_at is not None:
                uptime_seconds = max(0, int(time.monotonic() - rec.started_at))

        return {
            "id": rec.id,
            "name": rec.name,
            "command": rec.command,
            "cwd": rec.cwd,
            "autoStart": rec.auto_start,
            "policy": rec.policy,
            "status": rec.status,
            "cpuPercent": cpu_percent,
            "ramMb": ram_mb,
            "pid": rec.pid,
            "uptimeSeconds": uptime_seconds,
            "logs": list(rec.logs)[-30:],
        }

    def list_services(self) -> list[dict[str, Any]]:
        return [self.serialize_service(rec) for rec in self._services.values()]
