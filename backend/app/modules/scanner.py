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
    if "mcp" in lower or "msps" in lower:
        return "mcps"
    if "inteligencia artificial" in lower or re.search(r"(^|[\\/\s_-])ai([\\/\s_-]|$)", lower):
        return "ai-dev"
    return "development"


def _detect_stack(project_dir: Path, *, is_mcp_root: bool = False) -> list[str]:
    stack: list[str] = []
    pkg_json = project_dir / "package.json"
    pyproject = project_dir / "pyproject.toml"
    requirements = project_dir / "requirements.txt"
    pack_toml = project_dir / "pack.toml"
    dockerfile = project_dir / "Dockerfile"
    compose = project_dir / "docker-compose.yml"
    compose_yaml = project_dir / "docker-compose.yaml"
    mcp_manifests = (
        project_dir / "mcp.json",
        project_dir / "mcp_config.json",
        project_dir / "server.json",
    )

    is_mcp = is_mcp_root or any(p.is_file() for p in mcp_manifests)

    if pyproject.exists() or requirements.exists() or (project_dir / "server.py").is_file() or (project_dir / "main.py").is_file():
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
        if "fastmcp" in py_text or "modelcontextprotocol" in py_text or re.search(r"(^|[\s\"'\[,;])mcp([>=<\s\"'\]\n,;]|$)", py_text):
            is_mcp = True

    if pkg_json.exists():
        try:
            pkg_data = json.loads(pkg_json.read_text(encoding="utf-8", errors="ignore"))
            deps = {
                **(pkg_data.get("dependencies") or {}),
                **(pkg_data.get("devDependencies") or {}),
            }
            dep_keys_lower = {str(k).lower() for k in deps.keys()}
            pkg_name_lower = str(pkg_data.get("name") or "").lower()

            if any(k in dep_keys_lower for k in ("react", "vite", "next", "preact", "solid-js")):
                stack.append("React")
            else:
                stack.append("Node/TS")

            if (
                any("modelcontextprotocol" in k or "fastmcp" in k for k in dep_keys_lower)
                or "mcp" in pkg_name_lower
            ):
                is_mcp = True
        except (OSError, json.JSONDecodeError):
            stack.append("Node/TS")

    if is_mcp:
        stack.append("MCP")

    if pack_toml.exists():
        stack.append("Minecraft/Packwiz")

    if dockerfile.exists() or compose.exists() or compose_yaml.exists():
        stack.append("Docker")

    # Deduplicate while preserving order
    return list(dict.fromkeys(stack))


def _has_project_markers(folder: Path, *, is_mcp_root: bool = False) -> tuple[bool, list[str], bool]:
    """Returns (is_project, stack, has_manifest) for a candidate directory."""
    manifest_file = folder / "nodedeck.manifest.json"
    has_manifest = manifest_file.is_file()
    has_git = (folder / ".git").exists()
    has_entry_script = any(
        (folder / fname).is_file()
        for fname in (
            "package.json",
            "pyproject.toml",
            "requirements.txt",
            "mcp.json",
            "mcp_config.json",
            "server.json",
            "server.py",
            "main.py",
            "index.js",
            "index.ts",
            "pack.toml",
            "Dockerfile",
        )
    )
    if not has_entry_script and not has_manifest and not has_git:
        return False, [], False
    stack = _detect_stack(folder, is_mcp_root=is_mcp_root)
    return True, stack, has_manifest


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

    def _collect_candidates(
        self,
        root_path: Path,
        *,
        is_mcp_root: bool,
        max_depth: int,
    ) -> list[tuple[Path, list[str], bool]]:
        """Discovers direct projects and, for non-project category folders, nested repos up to max_depth."""
        results: list[tuple[Path, list[str], bool]] = []

        def _walk(current: Path, depth: int) -> None:
            try:
                children = sorted(current.iterdir(), key=lambda p: p.name.lower())
            except OSError:
                return
            for entry in children:
                if not entry.is_dir() or entry.name in SKIP_DIRS or entry.name.startswith("."):
                    continue
                is_proj, stack, has_manifest = _has_project_markers(
                    entry, is_mcp_root=is_mcp_root
                )
                if is_proj:
                    results.append((entry, stack, has_manifest))
                elif depth < max_depth:
                    _walk(entry, depth + 1)

        _walk(root_path, 1)
        return results

    async def scan(self) -> list[dict[str, Any]]:
        listening = _discover_listening_ports_by_cwd()
        discovered: list[dict[str, Any]] = []
        manifest_paths: list[Path] = []
        slugs: dict[str, str] = {}
        seen_roots: set[str] = set()
        seen_paths: set[str] = set()
        seen_ids: set[str] = set()
        max_depth = max(1, min(3, int(getattr(self.settings, "scan_depth", 2))))

        for raw_root in self.settings.scan_roots:
            root_path = Path(raw_root)
            if not root_path.exists() or not root_path.is_dir():
                continue

            resolved_root = root_path.resolve()
            root_key = str(resolved_root).lower()
            if root_key in seen_roots:
                continue
            seen_roots.add(root_key)

            env_id = _classify_environment(root_path)
            is_mcp_root = env_id == "mcps"

            candidates = self._collect_candidates(
                root_path,
                is_mcp_root=is_mcp_root,
                max_depth=max_depth,
            )

            for entry, stack, has_manifest in candidates:
                resolved_entry = entry.resolve()
                entry_key = str(resolved_entry).lower()
                if entry_key in seen_paths:
                    continue
                seen_paths.add(entry_key)

                if has_manifest:
                    manifest_paths.append(entry / "nodedeck.manifest.json")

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

                base_id = _slug_id(entry.name, env_id)
                proj_id = base_id
                suffix = 2
                while proj_id in seen_ids:
                    proj_id = f"{base_id}-{suffix}"
                    suffix += 1
                seen_ids.add(proj_id)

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

    def _resolve_project_dir(self, project_id: str) -> tuple[dict[str, Any], Path]:
        project = next((p for p in self._projects if p["id"] == project_id), None)
        if project is None:
            raise KeyError(f"Proyecto no encontrado: {project_id}")

        target_path = Path(project["fullPath"]).resolve()
        if not self.settings.is_path_within_scan_roots(target_path):
            raise PermissionError("La ruta del proyecto está fuera de SCAN_ROOTS.")
        if not target_path.exists() or not target_path.is_dir():
            raise FileNotFoundError("La carpeta del proyecto ya no existe.")
        return project, target_path

    def export_project_context(self, project_id: str) -> dict[str, Any]:
        """Generates a compact, token-minimal Markdown context snapshot for AI prompts."""
        project, target_path = self._resolve_project_dir(project_id)
        branch = str(project.get("gitBranch") or "sin-git")
        markdown = build_project_context_markdown(
            target_path,
            project_name=str(project["name"]),
            git_branch=branch,
        )
        return {
            "ok": True,
            "projectId": project["id"],
            "projectName": project["name"],
            "markdown": markdown,
            "charCount": len(markdown),
        }

    def create_git_checkpoint(self, project_id: str) -> dict[str, Any]:
        """Creates a non-destructive Git stash checkpoint and immediately reapplies it."""
        project, target_path = self._resolve_project_dir(project_id)
        if not (target_path / ".git").exists():
            return {
                "ok": False,
                "created": False,
                "label": None,
                "message": "El proyecto no es un repositorio Git.",
            }

        creationflags = CREATE_NO_WINDOW if os.name == "nt" else 0
        try:
            status_res = subprocess.run(
                ["git", "status", "--porcelain"],
                cwd=str(target_path),
                capture_output=True,
                text=True,
                timeout=4.0,
                check=False,
                creationflags=creationflags,
            )
            if status_res.returncode != 0:
                return {
                    "ok": False,
                    "created": False,
                    "label": None,
                    "message": "No se pudo consultar git status.",
                }
            dirty_lines = [line for line in status_res.stdout.splitlines() if line.strip()]
            if not dirty_lines:
                return {
                    "ok": True,
                    "created": False,
                    "label": None,
                    "message": "Sin cambios pendientes.",
                }

            timestamp = datetime.now().strftime("%Y%m%d-%H%M%S")
            label = f"nodedeck-checkpoint-{timestamp}"
            push_res = subprocess.run(
                ["git", "stash", "push", "-u", "-m", label],
                cwd=str(target_path),
                capture_output=True,
                text=True,
                timeout=15.0,
                check=False,
                creationflags=creationflags,
            )
            if push_res.returncode != 0:
                err = (push_res.stderr or push_res.stdout or "Error en git stash push").strip()
                return {
                    "ok": False,
                    "created": False,
                    "label": None,
                    "message": err[:160],
                }

            apply_res = subprocess.run(
                ["git", "stash", "apply", "stash@{0}"],
                cwd=str(target_path),
                capture_output=True,
                text=True,
                timeout=15.0,
                check=False,
                creationflags=creationflags,
            )
            if apply_res.returncode != 0:
                err = (apply_res.stderr or apply_res.stdout or "Stash creado, fallo al reaplicar").strip()
                return {
                    "ok": False,
                    "created": True,
                    "label": label,
                    "message": f"Guardado ({label}), revisa git stash apply: {err[:110]}",
                }

            return {
                "ok": True,
                "created": True,
                "label": label,
                "message": f"Checkpoint {label} guardado.",
            }
        except (OSError, subprocess.SubprocessError) as exc:
            return {
                "ok": False,
                "created": False,
                "label": None,
                "message": f"Error Git: {exc}",
            }


def _extract_project_scripts(project_dir: Path) -> list[str]:
    """Reads npm/python scripts without dumping full manifest files."""
    scripts: list[str] = []

    pkg_json = project_dir / "package.json"
    if pkg_json.is_file():
        try:
            data = json.loads(pkg_json.read_text(encoding="utf-8", errors="ignore"))
            raw_scripts = data.get("scripts")
            if isinstance(raw_scripts, dict):
                for name, cmd in list(raw_scripts.items())[:15]:
                    scripts.append(f"`npm run {name}`: `{str(cmd).strip()[:90]}`")
        except (OSError, json.JSONDecodeError):
            pass

    pyproject = project_dir / "pyproject.toml"
    if pyproject.is_file():
        try:
            import tomllib

            toml_data = tomllib.loads(pyproject.read_text(encoding="utf-8", errors="ignore"))
            proj_scripts = toml_data.get("project", {}).get("scripts")
            if isinstance(proj_scripts, dict):
                for name, entry in list(proj_scripts.items())[:10]:
                    scripts.append(f"`{name}`: `{str(entry).strip()[:90]}`")
            poetry_scripts = toml_data.get("tool", {}).get("poetry", {}).get("scripts")
            if isinstance(poetry_scripts, dict):
                for name, entry in list(poetry_scripts.items())[:10]:
                    scripts.append(f"`poetry run {name}`: `{str(entry).strip()[:90]}`")
        except Exception:
            pass

    return scripts


def build_project_context_markdown(
    project_dir: Path,
    *,
    project_name: Optional[str] = None,
    git_branch: Optional[str] = None,
    max_git_lines: int = 25,
    max_tree_entries: int = 60,
) -> str:
    """Builds a compact, token-minimal Markdown summary for AI agent prompts."""
    resolved = project_dir.resolve()
    name = project_name or resolved.name
    creationflags = CREATE_NO_WINDOW if os.name == "nt" else 0

    branch = git_branch
    git_lines: list[str] = []
    if (resolved / ".git").exists():
        try:
            if not branch or branch == "sin-git":
                b_res = subprocess.run(
                    ["git", "rev-parse", "--abbrev-ref", "HEAD"],
                    cwd=str(resolved),
                    capture_output=True,
                    text=True,
                    timeout=2.0,
                    check=False,
                    creationflags=creationflags,
                )
                if b_res.returncode == 0 and b_res.stdout.strip():
                    branch = b_res.stdout.strip()
            s_res = subprocess.run(
                ["git", "status", "--short"],
                cwd=str(resolved),
                capture_output=True,
                text=True,
                timeout=2.0,
                check=False,
                creationflags=creationflags,
            )
            if s_res.returncode == 0:
                git_lines = [line.rstrip() for line in s_res.stdout.splitlines() if line.strip()]
        except (OSError, subprocess.SubprocessError):
            pass

    tree_lines: list[str] = []
    count = 0
    try:
        top_entries = sorted(
            resolved.iterdir(),
            key=lambda p: (not p.is_dir(), p.name.lower()),
        )
    except OSError:
        top_entries = []

    for entry in top_entries:
        if count >= max_tree_entries:
            tree_lines.append("... (truncado)")
            break
        if entry.name in SKIP_DIRS:
            continue
        if entry.is_dir():
            tree_lines.append(f"{entry.name}/")
            count += 1
            try:
                sub_entries = sorted(
                    entry.iterdir(),
                    key=lambda p: (not p.is_dir(), p.name.lower()),
                )
            except OSError:
                sub_entries = []
            for sub in sub_entries:
                if count >= max_tree_entries:
                    tree_lines.append("  ... (truncado)")
                    break
                if sub.name in SKIP_DIRS:
                    continue
                suffix = "/" if sub.is_dir() else ""
                tree_lines.append(f"  {sub.name}{suffix}")
                count += 1
        else:
            tree_lines.append(entry.name)
            count += 1

    scripts = _extract_project_scripts(resolved)

    sections: list[str] = [
        f"# Proyecto: {name}",
        f"- Ruta: `{resolved}`",
        f"- Rama Git: `{branch or 'sin-git'}`",
        "",
        "## Estructura (2 niveles)",
        "```text",
        *(tree_lines or ["(vacío)"]),
        "```",
    ]

    sections.append("")
    sections.append("## Git status")
    if git_lines:
        shown = git_lines[:max_git_lines]
        if len(git_lines) > max_git_lines:
            shown.append(f"... (+{len(git_lines) - max_git_lines} más)")
        sections.extend(["```text", *shown, "```"])
    else:
        sections.append("_Limpio / sin repositorio Git._")

    if scripts:
        sections.append("")
        sections.append("## Scripts")
        sections.extend(f"- {item}" for item in scripts)

    return "\n".join(sections).strip() + "\n"

