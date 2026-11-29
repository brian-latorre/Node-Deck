from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

import psutil

from app.config import Settings
from app.modules.services import ServiceManager

SKIP_DIRS = {
    "node_modules",
    ".venv",
    "venv",
    ".git",
    "dist",
    "build",
    "__pycache__",
    ".next",
    ".mypy_cache",
    ".pytest_cache",
}

CREATE_NO_WINDOW = 0x08000000


def _slug_id(name: str, env: str) -> str:
    clean = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "project"
    return f"proj-{env}-{clean}"


def _format_relative_time(mtime: float) -> tuple[str, int]:
    diff_sec = max(0, int(time.time() - mtime))
    mins = diff_sec // 60
    if mins < 1:
        return "Ahora", 0
    if mins < 60:
        return f"Hace {mins} min", mins
    hours = mins // 60
    if hours < 24:
        return f"Hace {hours} h", mins
    days = hours // 24
    if days == 1:
        return "Ayer", mins
    return f"Hace {days} días", mins


def _classify_environment(root_path: Path) -> str:
    lower = str(root_path).lower()
    if "inteligencia artificial" in lower or "ai" in lower:
        return "ai-dev"
    return "development"


def _detect_stack(project_dir: Path) -> list[str]:
    stack: list[str] = []
    pkg_json = project_dir / "package.json"
    pyproject = project_dir / "pyproject.toml"
    requirements = project_dir / "requirements.txt"
    pack_toml = project_dir / "pack.toml"
    dockerfile = project_dir / "Dockerfile"
    compose = project_dir / "docker-compose.yml"
    compose_yaml = project_dir / "docker-compose.yaml"

    if pyproject.exists() or requirements.exists():
        stack.append("Python")
        py_text = ""
        for fp in (pyproject, requirements):
            if fp.exists():
                try:
                    py_text += fp.read_text(encoding="utf-8", errors="ignore").lower()
                except OSError:
                    pass
        if "fastapi" in py_text:
            stack.append("FastAPI")

    if pkg_json.exists():
        try:
            pkg_data = json.loads(pkg_json.read_text(encoding="utf-8", errors="ignore"))
            deps = {
                **pkg_data.get("dependencies", {}),
                **pkg_data.get("devDependencies", {}),
            }
            if "react" in deps or "vite" in deps:
                stack.append("React")
            else:
                stack.append("React")
        except (OSError, json.JSONDecodeError):
            stack.append("React")

    if pack_toml.exists():
        stack.append("Minecraft/Packwiz")

    if dockerfile.exists() or compose.exists() or compose_yaml.exists():
        stack.append("Docker")

    return stack


def _read_git_status(project_dir: Path) -> tuple[str, int]:
    if not (project_dir / ".git").exists():
        return "sin-git", 0
    creationflags = CREATE_NO_WINDOW if os.name == "nt" else 0
    try:
        branch_res = subprocess.run(
            ["git", "rev-parse", "--abbrev-ref", "HEAD"],
            cwd=str(project_dir),
            capture_output=True,
            text=True,
            timeout=2.0,
            check=False,
            creationflags=creationflags,
        )
        branch = branch_res.stdout.strip() if branch_res.returncode == 0 else "main"
        status_res = subprocess.run(
            ["git", "status", "--porcelain"],
            cwd=str(project_dir),
            capture_output=True,
            text=True,
            timeout=2.0,
            check=False,
            creationflags=creationflags,
        )
        dirty = (
            len([line for line in status_res.stdout.splitlines() if line.strip()])
            if status_res.returncode == 0
            else 0
        )
        return branch or "main", dirty
    except (OSError, subprocess.SubprocessError):
        return "sin-git", 0


def _discover_listening_ports_by_cwd() -> list[tuple[Path, int]]:
    """Passively maps active local listening ports to their process CWD."""
    results: list[tuple[Path, int]] = []
    try:
        connections = psutil.net_connections(kind="inet")
    except (psutil.Error, PermissionError, OSError):
        return results

    seen_pids: dict[int, Optional[Path]] = {}
    for conn in connections:
        if conn.status != psutil.CONN_LISTEN or not conn.laddr or conn.pid is None:
            continue
        port = int(conn.laddr.port)
        if conn.pid not in seen_pids:
            try:
                cwd_str = psutil.Process(conn.pid).cwd()
                seen_pids[conn.pid] = Path(cwd_str).resolve()
            except (psutil.Error, OSError):
                seen_pids[conn.pid] = None
        cwd_path = seen_pids[conn.pid]
        if cwd_path is not None:
            results.append((cwd_path, port))
    return results


class ProjectScanner:
    """Scans configured local roots for projects, manifests, Git status, and ports."""

    def __init__(
        self,
        *,
        settings: Settings,
        service_manager: ServiceManager,
    ) -> None:
        self.settings = settings
        self.service_manager = service_manager
        self._projects: list[dict[str, Any]] = []
        self._folder_slugs: dict[str, str] = {}

    def get_discovered_slugs(self) -> dict[str, str]:
        """Returns {lowercase_slug: project_name} for dynamic zero-token idea routing."""
        return dict(self._folder_slugs)

    async def scan(self) -> list[dict[str, Any]]:
        listening = _discover_listening_ports_by_cwd()
        discovered: list[dict[str, Any]] = []
        manifest_paths: list[Path] = []
        slugs: dict[str, str] = {}

        for raw_root in self.settings.scan_roots:
            root_path = Path(raw_root)
            if not root_path.exists() or not root_path.is_dir():
                continue

            env_id = _classify_environment(root_path)
            resolved_root = root_path.resolve()

            try:
                children = sorted(root_path.iterdir(), key=lambda p: p.name.lower())
            except OSError:
                continue

            for entry in children:
                if not entry.is_dir() or entry.name in SKIP_DIRS or entry.name.startswith("."):
                    continue

                resolved_entry = entry.resolve()
                # Check direct marker files or manifest inside project folder.
                stack = _detect_stack(entry)
                manifest_file = entry / "nodedeck.manifest.json"
                has_manifest = manifest_file.exists() and manifest_file.is_file()
                if has_manifest:
                    manifest_paths.append(manifest_file)

                # Include folders with detected stack, .git, or nodedeck.manifest.json.
                if not stack and not has_manifest and not (entry / ".git").exists():
                    continue

                branch, dirty = _read_git_status(entry)
                try:
                    mtime = entry.stat().st_mtime
                except OSError:
                    mtime = time.time()
                modified_label, modified_mins = _format_relative_time(mtime)

                active_port: Optional[int] = None
                for proc_cwd, port in listening:
                    try:
                        if proc_cwd == resolved_entry or proc_cwd.is_relative_to(resolved_entry):
                            active_port = port
                            break
                    except ValueError:
                        continue

                proj_id = _slug_id(entry.name, env_id)
                project_dict = {
                    "id": proj_id,
                    "name": entry.name,
                    "environment": env_id,
                    "rootPath": str(resolved_root),
                    "fullPath": str(resolved_entry),
                    "stack": stack,
                    "gitBranch": branch,
                    "dirtyFiles": dirty,
                    "activePort": active_port,
                    "lastModifiedLabel": modified_label,
                    "lastModifiedMinutesAgo": modified_mins,
                }
                discovered.append(project_dict)

                slug_key = re.sub(r"[^a-z0-9-]+", "-", entry.name.lower()).strip("-")
                if slug_key:
                    slugs[slug_key] = entry.name

        for manifest_path in manifest_paths:
            await self.service_manager.ingest_manifest_file(manifest_path)

        discovered.sort(key=lambda item: item["lastModifiedMinutesAgo"])
        self._projects = discovered
        self._folder_slugs = slugs
        return list(self._projects)

    def list_projects(
        self,
        *,
        env: Optional[str] = None,
        stack: Optional[str] = None,
    ) -> list[dict[str, Any]]:
        results = self._projects
        if env and env != "all":
            results = [p for p in results if p["environment"] == env]
        if stack and stack != "all":
            stack_lower = stack.lower()
            results = [
                p
                for p in results
                if any(s.lower() == stack_lower for s in p["stack"])
            ]
        return list(results)

    def run_safe_action(self, project_id: str, action: str) -> dict[str, Any]:
        project = next((p for p in self._projects if p["id"] == project_id), None)
        if project is None:
            raise KeyError(f"Proyecto no encontrado: {project_id}")

        target_path = Path(project["fullPath"]).resolve()
        if not self.settings.is_path_within_scan_roots(target_path):
            raise PermissionError("La ruta del proyecto está fuera de SCAN_ROOTS.")
        if not target_path.exists():
            return {"ok": False, "message": "La carpeta del proyecto ya no existe."}

        creationflags = CREATE_NO_WINDOW if os.name == "nt" else 0
        if action == "open-folder":
            if os.name == "nt":
                explorer_bin = shutil.which("explorer") or "explorer.exe"
                subprocess.Popen(
                    [explorer_bin, str(target_path)],
                    creationflags=creationflags,
                )
            return {"ok": True, "message": f"Explorador abierto en {target_path}"}

        if action == "terminal":
            if os.name == "nt":
                wt_bin = shutil.which("wt")
                if wt_bin:
                    subprocess.Popen(
                        [wt_bin, "-d", str(target_path)],
                        cwd=str(target_path),
                        creationflags=creationflags,
                    )
                else:
                    pwsh_bin = shutil.which("powershell") or "powershell.exe"
                    subprocess.Popen(
                        [pwsh_bin, "-NoExit"],
                        cwd=str(target_path),
                    )
            return {
                "ok": True,
                "message": f"Terminal iniciada en {project['name']} ({project['gitBranch']})",
            }

        if action == "ide":
            if os.name == "nt":
                code_bin = shutil.which("code") or "code.cmd"
                subprocess.Popen(
                    [code_bin, str(target_path)],
                    cwd=str(target_path),
                    creationflags=creationflags,
                )
            return {"ok": True, "message": f"IDE abierto para {project['name']}"}

        if action == "run-dev":
            return {
                "ok": True,
                "message": f"Usa Service Deck o nodedeck.manifest.json para iniciar {project['name']}.",
            }

        raise ValueError(f"Acción de proyecto no soportada: {action}")
