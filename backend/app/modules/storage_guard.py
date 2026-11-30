from __future__ import annotations

import asyncio
import logging
import os
import re
import shutil
import subprocess
import time
import uuid
from pathlib import Path
from typing import Any, Callable, Iterable, Literal, Optional

import psutil

from app.config import Settings
from app.core.database import Database
from app.core.event_bus import EventBus
from app.modules.jellyfin import JellyfinClient

logger = logging.getLogger("nodedeck.storage_guard")

STORAGE_TARGETS_KV_KEY = "storage_guard_targets_v1"
STORAGE_SETTINGS_KV_KEY = "storage_guard_settings_v1"

StorageTier = Literal["media_caches", "safe_temps", "dev_artifacts"]

VALID_TIERS: tuple[StorageTier, ...] = (
    "media_caches",
    "safe_temps",
    "dev_artifacts",
)

SAFE_CLEAN_TIERS: tuple[StorageTier, ...] = (
    "media_caches",
    "safe_temps",
)

TIER_METADATA: dict[StorageTier, dict[str, Any]] = {
    "media_caches": {
        "label": "Caché media",
        "level": 1,
        "description": "Stremio, Nuvio y Jellyfin",
    },
    "safe_temps": {
        "label": "Temporales seguros",
        "level": 1,
        "description": "Temp >24h, pip/uv/npm y pycache",
    },
    "dev_artifacts": {
        "label": "Artefactos dev inactivos",
        "level": 2,
        "description": "node_modules, dist, build, .next, target",
    },
}

MEDIA_LOCK_PROCESSES: dict[str, tuple[str, ...]] = {
    "stremio": ("stremio.exe", "stremio-runtime.exe", "stremio"),
    "nuvio": ("nuvio.exe", "nuvio"),
}

DEV_ARTIFACT_DIR_NAMES = ("node_modules", "dist", "build", ".next", "target")
SAFE_PY_CACHE_NAMES = ("__pycache__", ".pytest_cache")

# Directories that must NEVER be deleted under any circumstance
PROTECTED_WINDOWS_SUBPATHS = (
    "windows",
    "program files",
    "program files (x86)",
    "programdata",
    "system volume information",
    "$recycle.bin",
    "perflogs",
    "recovery",
)

PROTECTED_POSIX_DIRS = {
    "/",
    "/bin",
    "/boot",
    "/dev",
    "/etc",
    "/home",
    "/lib",
    "/lib64",
    "/opt",
    "/proc",
    "/root",
    "/run",
    "/sbin",
    "/srv",
    "/sys",
    "/usr",
    "/var",
}

PROTECTED_USER_SUBDIRS = {
    "desktop",
    "documents",
    "downloads",
    "pictures",
    "videos",
    "music",
    "favorites",
    "onedrive",
    "contacts",
    "links",
    "saved games",
    "searches",
}

TEMP_MIN_AGE_SECONDS = 24 * 3600
CREATE_NO_WINDOW = 0x08000000


def _normalize_win_str(raw: str) -> str:
    return raw.replace("/", "\\").rstrip("\\").lower()


def is_dangerous_path(raw_path: str | Path) -> tuple[bool, Optional[str]]:
    """
    Canonicalizes a path and rejects drive roots, OS system directories, Program Files,
    user profile roots, AppData roots, or personal user shell folders.
    """
    text = str(raw_path or "").strip()
    if not text:
        return True, "Ruta vacía."

    # Catch raw Windows root/system patterns even when running cross-platform tests on Linux
    win_norm = _normalize_win_str(text)
    if re.fullmatch(r"[a-z]:", win_norm):
        return True, "No se permite la raíz de una unidad."

    win_drive_match = re.match(r"^([a-z]):\\(.*)$", win_norm)
    if win_drive_match:
        tail = win_drive_match.group(2).strip("\\")
        if not tail:
            return True, "No se permite la raíz de una unidad."
        parts = [p for p in tail.split("\\") if p]
        if not parts:
            return True, "No se permite la raíz de una unidad."
        first = parts[0]
        if first in PROTECTED_WINDOWS_SUBPATHS:
            return True, f"Directorio protegido del sistema: {parts[0]}."
        # Block C:\Users and C:\Users\<username> (profile root) and top-level personal folders
        if first == "users":
            if len(parts) <= 2:
                return True, "No se permite la raíz del perfil de usuario."
            if len(parts) == 3 and parts[2] in PROTECTED_USER_SUBDIRS | {"appdata"}:
                return True, f"Carpeta de perfil protegida: {parts[2]}."
            if len(parts) == 4 and parts[2] == "appdata" and parts[3] in ("local", "roaming", "locallow"):
                return True, "No se permite la raíz de AppData."
        # Block top-level dev root itself (e.g., C:\Dev)
        if len(parts) == 1 and first in ("dev", "projects", "work"):
            return True, "No se permite borrar la raíz de desarrollo."

    try:
        candidate = Path(text)
        if candidate.is_symlink():
            return True, "No se permiten enlaces simbólicos directos."
        resolved = candidate.resolve()
    except (OSError, RuntimeError, ValueError):
        return True, "No se pudo canonicalizar la ruta."

    # Drive/filesystem root check
    if resolved == resolved.parent:
        return True, "No se permite la raíz del sistema de archivos."

    resolved_str = str(resolved)
    if resolved_str in PROTECTED_POSIX_DIRS:
        return True, f"Directorio protegido del sistema: {resolved_str}."

    # Check against actual current user's profile and AppData roots
    try:
        home = Path.home().resolve()
    except (OSError, RuntimeError):
        home = None

    if home is not None:
        if resolved == home:
            return True, "No se permite la raíz del perfil de usuario."
        if resolved.parent == home and resolved.name.lower() in PROTECTED_USER_SUBDIRS | {"appdata"}:
            return True, f"Carpeta de perfil protegida: {resolved.name}."

    for env_var in ("APPDATA", "LOCALAPPDATA", "USERPROFILE", "SYSTEMROOT", "WINDIR", "PROGRAMFILES", "PROGRAMFILES(X86)"):
        env_val = os.environ.get(env_var)
        if not env_val:
            continue
        try:
            env_resolved = Path(env_val).resolve()
        except (OSError, RuntimeError):
            continue
        if resolved == env_resolved:
            return True, f"Directorio protegido ({env_var})."
        if env_var in ("SYSTEMROOT", "WINDIR", "PROGRAMFILES", "PROGRAMFILES(X86)"):
            try:
                if resolved.is_relative_to(env_resolved):
                    return True, f"Directorio dentro de ruta protegida ({env_var})."
            except ValueError:
                pass

    return False, None


def detect_running_media_apps(
    process_names_override: Optional[Iterable[str]] = None,
) -> set[str]:
    """Returns active media app keys ('stremio', 'nuvio') currently running."""
    running_names: set[str] = set()
    if process_names_override is not None:
        running_names = {str(name).strip().lower() for name in process_names_override if name}
    else:
        try:
            for proc in psutil.process_iter(attrs=["name"]):
                raw_name = proc.info.get("name")
                if raw_name:
                    running_names.add(str(raw_name).strip().lower())
        except Exception:
            return set()

    locked: set[str] = set()
    for app_key, markers in MEDIA_LOCK_PROCESSES.items():
        if any(marker in running_names for marker in markers):
            locked.add(app_key)
    return locked


def measure_directory_bytes(
    target: Path,
    *,
    min_age_seconds: Optional[float] = None,
    now_ts: Optional[float] = None,
    max_files: int = 120_000,
) -> tuple[int, int]:
    """Calculates (total_bytes, file_count) without following symlinks."""
    if not target.exists():
        return 0, 0
    if target.is_symlink():
        return 0, 0

    now = now_ts if now_ts is not None else time.time()
    if target.is_file():
        try:
            st = target.lstat()
            if min_age_seconds is not None and (now - st.st_mtime) < min_age_seconds:
                return 0, 0
            return int(st.st_size), 1
        except OSError:
            return 0, 0

    total_bytes = 0
    file_count = 0
    stack: list[Path] = [target]

    while stack and file_count < max_files:
        current = stack.pop()
        try:
            with os.scandir(current) as it:
                for entry in it:
                    try:
                        if entry.is_symlink():
                            continue
                        if entry.is_dir(follow_symlinks=False):
                            stack.append(Path(entry.path))
                        elif entry.is_file(follow_symlinks=False):
                            st = entry.stat(follow_symlinks=False)
                            if (
                                min_age_seconds is not None
                                and (now - st.st_mtime) < min_age_seconds
                            ):
                                continue
                            total_bytes += int(st.st_size)
                            file_count += 1
                            if file_count >= max_files:
                                break
                    except OSError:
                        continue
        except OSError:
            continue

    return total_bytes, file_count


def clean_path_safely(
    target: Path,
    *,
    delete_contents_only: bool = True,
    min_age_seconds: Optional[float] = None,
    now_ts: Optional[float] = None,
) -> dict[str, int]:
    """
    Safely removes files/subdirectories inside a verified path.
    Canonicalizes first, refuses dangerous paths/symlinks, and skips locked PermissionError files.
    """
    dangerous, reason = is_dangerous_path(target)
    if dangerous:
        raise PermissionError(reason or "Ruta bloqueada por seguridad.")

    resolved = target.resolve()
    if not resolved.exists() or resolved.is_symlink():
        return {"freedBytes": 0, "deletedCount": 0, "skippedCount": 0}

    now = now_ts if now_ts is not None else time.time()
    freed_bytes = 0
    deleted_count = 0
    skipped_count = 0

    if resolved.is_file():
        try:
            st = resolved.lstat()
            if min_age_seconds is not None and (now - st.st_mtime) < min_age_seconds:
                return {"freedBytes": 0, "deletedCount": 0, "skippedCount": 0}
            resolved.unlink()
            return {"freedBytes": int(st.st_size), "deletedCount": 1, "skippedCount": 0}
        except (PermissionError, OSError):
            return {"freedBytes": 0, "deletedCount": 0, "skippedCount": 1}

    # Walk bottom-up so files are deleted before their empty parent folders
    for dirpath, dirnames, filenames in os.walk(resolved, topdown=False, followlinks=False):
        current_dir = Path(dirpath)
        for fname in filenames:
            fpath = current_dir / fname
            try:
                if fpath.is_symlink():
                    skipped_count += 1
                    continue
                st = fpath.lstat()
                if min_age_seconds is not None and (now - st.st_mtime) < min_age_seconds:
                    continue
                size = int(st.st_size)
                fpath.unlink()
                freed_bytes += size
                deleted_count += 1
            except (PermissionError, OSError):
                skipped_count += 1

        for dname in dirnames:
            dpath = current_dir / dname
            try:
                if dpath.is_symlink():
                    skipped_count += 1
                    continue
                if min_age_seconds is None:
                    dpath.rmdir()
                else:
                    # Only remove now-empty subdirectories
                    if not any(dpath.iterdir()):
                        dpath.rmdir()
            except (PermissionError, OSError):
                # Subdirectory still has locked or recent files; skip cleanly
                pass

    if not delete_contents_only and min_age_seconds is None:
        try:
            if resolved.exists() and not any(resolved.iterdir()):
                resolved.rmdir()
        except (PermissionError, OSError):
            pass

    return {
        "freedBytes": freed_bytes,
        "deletedCount": deleted_count,
        "skippedCount": skipped_count,
    }


def _is_git_clean(project_dir: Path) -> bool:
    if not (project_dir / ".git").exists():
        return True
    creationflags = CREATE_NO_WINDOW if os.name == "nt" else 0
    try:
        res = subprocess.run(
            ["git", "status", "--porcelain"],
            cwd=str(project_dir),
            capture_output=True,
            text=True,
            timeout=2.5,
            check=False,
            creationflags=creationflags,
        )
        return res.returncode == 0 and not res.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        # Conservative default: if Git check fails, do NOT mark eligible for deletion
        return False


def _latest_project_mtime(project_dir: Path, ignore_dirs: set[str]) -> float:
    """Returns latest mtime among project source files (skipping heavy artifact/git folders)."""
    latest = 0.0
    try:
        latest = max(latest, project_dir.stat().st_mtime)
    except OSError:
        return time.time()

    checked = 0
    stack: list[tuple[Path, int]] = [(project_dir, 0)]
    while stack and checked < 1500:
        curr, depth = stack.pop()
        if depth > 4:
            continue
        try:
            with os.scandir(curr) as it:
                for entry in it:
                    checked += 1
                    if checked >= 1500:
                        break
                    name = entry.name
                    if name == ".git" or name in ignore_dirs:
                        continue
                    try:
                        if entry.is_symlink():
                            continue
                        st = entry.stat(follow_symlinks=False)
                        if st.st_mtime > latest:
                            latest = st.st_mtime
                        if entry.is_dir(follow_symlinks=False):
                            stack.append((Path(entry.path), depth + 1))
                    except OSError:
                        continue
        except OSError:
            continue
    return latest


def _running_project_cwds() -> list[Path]:
    cwds: list[Path] = []
    try:
        for proc in psutil.process_iter(attrs=["cwd"]):
            raw_cwd = proc.info.get("cwd")
            if raw_cwd:
                try:
                    cwds.append(Path(str(raw_cwd)).resolve())
                except (OSError, RuntimeError):
                    continue
    except Exception:
        return []
    return cwds


def _has_running_process_in_project(project_dir: Path, running_cwds: list[Path]) -> bool:
    try:
        resolved = project_dir.resolve()
    except (OSError, RuntimeError):
        return True
    for cwd in running_cwds:
        try:
            if cwd == resolved or cwd.is_relative_to(resolved):
                return True
        except ValueError:
            continue
    return False


def _bytes_to_mb(num_bytes: int) -> float:
    return round(max(0, int(num_bytes)) / (1024 * 1024), 1)


def _bytes_to_gb(num_bytes: int) -> float:
    return round(max(0, int(num_bytes)) / (1024 * 1024 * 1024), 2)


class StorageGuardModule:
    """
    Pluggable BaseModule for disk usage monitoring, 3-tier dry-run storage scanning,
    strictly guarded cache cleanup, custom cache targets, and Jellyfin maintenance.
    """

    module_id = "storage_guard"

    def __init__(
        self,
        *,
        settings: Settings,
        db: Database,
        event_bus: EventBus,
        jellyfin_client: Optional[JellyfinClient] = None,
        disk_usage_provider: Optional[Callable[[str], Any]] = None,
        process_names_provider: Optional[Callable[[], Iterable[str]]] = None,
        runtime_settings_provider: Optional[Callable[[], dict[str, Any]]] = None,
    ) -> None:
        self.settings = settings
        self.db = db
        self.event_bus = event_bus
        self.jellyfin = jellyfin_client or JellyfinClient()
        self._disk_usage_provider = disk_usage_provider or psutil.disk_usage
        self._process_names_provider = process_names_provider
        self._runtime_settings_provider = runtime_settings_provider

        self._custom_targets: list[dict[str, Any]] = []
        self._disabled_builtin_ids: set[str] = set()
        self._low_disk_threshold_gb: float = 20.0
        self._dev_inactive_days: int = 30
        self._last_scan: Optional[dict[str, Any]] = None

    async def startup(self) -> None:
        await self._load_persisted_state()
        self.sync_from_runtime_settings()
        try:
            await self.scan()
        except Exception:
            logger.exception("Error inicializando escaneo de StorageGuardModule.")

    async def shutdown(self) -> None:
        return None

    async def get_snapshot_slice(self) -> dict[str, Any]:
        if self._last_scan is None:
            await self.scan()
        state = dict(self._last_scan or self._empty_scan_state())
        return {
            "storage": state,
            "lowDiskAlert": bool(state.get("lowDiskAlert", False)),
        }

    def sync_from_runtime_settings(self, cfg: Optional[dict[str, Any]] = None) -> None:
        source = cfg
        if source is None and self._runtime_settings_provider is not None:
            source = self._runtime_settings_provider()
        if not isinstance(source, dict):
            return

        if "lowDiskThresholdGb" in source and source["lowDiskThresholdGb"] is not None:
            try:
                self._low_disk_threshold_gb = max(
                    1.0, min(500.0, float(source["lowDiskThresholdGb"]))
                )
            except (TypeError, ValueError):
                pass

        if "devInactiveDays" in source and source["devInactiveDays"] is not None:
            try:
                self._dev_inactive_days = max(
                    1, min(365, int(source["devInactiveDays"]))
                )
            except (TypeError, ValueError):
                pass

        self.jellyfin.configure(
            base_url=str(source.get("jellyfinUrl") or ""),
            api_key=str(source.get("jellyfinApiKey") or ""),
            enabled=bool(source.get("jellyfinEnabled", False)),
        )

    async def _load_persisted_state(self) -> None:
        saved = await self.db.get_kv(STORAGE_TARGETS_KV_KEY, default={})
        if isinstance(saved, dict):
            raw_custom = saved.get("customTargets", [])
            if isinstance(raw_custom, list):
                self._custom_targets = [
                    {
                        "id": str(item["id"]),
                        "label": str(item["label"]),
                        "path": str(item["path"]),
                        "tier": str(item.get("tier", "safe_temps"))
                        if str(item.get("tier", "safe_temps")) in VALID_TIERS
                        else "safe_temps",
                        "enabled": bool(item.get("enabled", True)),
                        "custom": True,
                    }
                    for item in raw_custom
                    if isinstance(item, dict) and item.get("id") and item.get("path")
                ]
            disabled = saved.get("disabledBuiltinIds", [])
            if isinstance(disabled, list):
                self._disabled_builtin_ids = {str(x) for x in disabled if x}

    async def _save_persisted_state(self) -> None:
        await self.db.set_kv(
            STORAGE_TARGETS_KV_KEY,
            {
                "customTargets": self._custom_targets,
                "disabledBuiltinIds": sorted(self._disabled_builtin_ids),
            },
        )

    def _empty_scan_state(self) -> dict[str, Any]:
        return {
            "disk": {
                "drive": "C:\\" if os.name == "nt" else "/",
                "totalGb": 0.0,
                "usedGb": 0.0,
                "freeGb": 0.0,
                "usedPercent": 0.0,
                "thresholdGb": self._low_disk_threshold_gb,
            },
            "lowDiskAlert": False,
            "reclaimableBytes": 0,
            "reclaimableMb": 0.0,
            "reclaimableGb": 0.0,
            "reclaimableMbByCategory": {
                "media_caches": 0.0,
                "safe_temps": 0.0,
                "dev_artifacts": 0.0,
            },
            "devInactiveDays": self._dev_inactive_days,
            "runningMediaApps": [],
            "jellyfin": {
                "enabled": False,
                "configured": False,
                "online": False,
                "serverName": None,
                "version": None,
                "activeStreams": 0,
                "activeTranscodes": 0,
                "error": None,
            },
            "targets": [],
            "scannedAt": time.strftime("%Y-%m-%d %H:%M:%S"),
        }

    def _discover_builtin_targets(self) -> list[dict[str, Any]]:
        """Builds platform-appropriate Tier 1, Tier 2, and Tier 3 candidate targets."""
        targets: list[dict[str, Any]] = []
        local_app = os.environ.get("LOCALAPPDATA", "")
        roaming_app = os.environ.get("APPDATA", "")
        home = Path.home()

        # ---- Tier 1: Media Caches (Level 1) ----
        stremio_candidates = []
        if local_app:
            stremio_candidates.append(
                ("stremio-local-cache", "Stremio Cache (Local)", Path(local_app) / "stremio-server" / "stremio-cache")
            )
        if roaming_app:
            stremio_candidates.append(
                ("stremio-roaming-cache", "Stremio Cache (Roaming)", Path(roaming_app) / "stremio" / "stremio-server" / "stremio-cache")
            )
        for tid, label, path in stremio_candidates:
            targets.append(
                {
                    "id": tid,
                    "label": label,
                    "path": str(path),
                    "tier": "media_caches",
                    "level": 1,
                    "appLock": "stremio",
                    "deleteContentsOnly": True,
                    "minAgeSeconds": None,
                    "custom": False,
                    "enabled": tid not in self._disabled_builtin_ids,
                }
            )

        nuvio_candidates = []
        if local_app:
            nuvio_candidates.append(("nuvio-local-cache", "Nuvio Cache (Local)", Path(local_app) / "Nuvio"))
        if roaming_app:
            nuvio_candidates.append(("nuvio-roaming-cache", "Nuvio Cache (Roaming)", Path(roaming_app) / "Nuvio"))
        for tid, label, path in nuvio_candidates:
            targets.append(
                {
                    "id": tid,
                    "label": label,
                    "path": str(path),
                    "tier": "media_caches",
                    "level": 1,
                    "appLock": "nuvio",
                    "deleteContentsOnly": True,
                    "minAgeSeconds": None,
                    "custom": False,
                    "enabled": tid not in self._disabled_builtin_ids,
                }
            )

        # ---- Tier 2: Safe Temps (Level 1) ----
        win_temp = os.environ.get("TEMP") or os.environ.get("TMP")
        if win_temp:
            targets.append(
                {
                    "id": "windows-temp-24h",
                    "label": "Windows Temp (>24h)",
                    "path": str(Path(win_temp)),
                    "tier": "safe_temps",
                    "level": 1,
                    "appLock": None,
                    "deleteContentsOnly": True,
                    "minAgeSeconds": TEMP_MIN_AGE_SECONDS,
                    "custom": False,
                    "enabled": "windows-temp-24h" not in self._disabled_builtin_ids,
                }
            )

        pkg_caches: list[tuple[str, str, Path]] = []
        if local_app:
            pkg_caches.extend(
                [
                    ("pip-cache", "pip Cache", Path(local_app) / "pip" / "Cache"),
                    ("uv-cache", "uv Cache", Path(local_app) / "uv" / "cache"),
                    ("npm-cache", "npm Cache", Path(local_app) / "npm-cache"),
                ]
            )
        if roaming_app:
            pkg_caches.append(("npm-roaming-cache", "npm Cache (Roaming)", Path(roaming_app) / "npm-cache"))
        if not local_app and not roaming_app:
            pkg_caches.extend(
                [
                    ("pip-cache", "pip Cache", home / ".cache" / "pip"),
                    ("uv-cache", "uv Cache", home / ".cache" / "uv"),
                    ("npm-cache", "npm Cache", home / ".npm"),
                ]
            )
        for tid, label, path in pkg_caches:
            targets.append(
                {
                    "id": tid,
                    "label": label,
                    "path": str(path),
                    "tier": "safe_temps",
                    "level": 1,
                    "appLock": None,
                    "deleteContentsOnly": True,
                    "minAgeSeconds": None,
                    "custom": False,
                    "enabled": tid not in self._disabled_builtin_ids,
                }
            )

        # Scan dev roots for __pycache__ / .pytest_cache (Tier 2) and inactive dev_artifacts (Tier 3)
        running_cwds = _running_project_cwds()
        now_ts = time.time()
        inactivity_cutoff = now_ts - (self._dev_inactive_days * 86400)

        for root_raw in self.settings.scan_roots:
            root = Path(root_raw)
            if not root.exists() or not root.is_dir():
                continue
            try:
                children = sorted(root.iterdir(), key=lambda p: p.name.lower())
            except OSError:
                continue

            for project_dir in children:
                if not project_dir.is_dir() or project_dir.name.startswith("."):
                    continue

                # Tier 2: Python caches inside project (depth <= 2 to stay snappy)
                for cache_name in SAFE_PY_CACHE_NAMES:
                    direct_cache = project_dir / cache_name
                    if direct_cache.is_dir() and not direct_cache.is_symlink():
                        tid = f"pycache-{project_dir.name.lower()}-{cache_name.strip('.')}"
                        targets.append(
                            {
                                "id": tid,
                                "label": f"{project_dir.name}/{cache_name}",
                                "path": str(direct_cache),
                                "tier": "safe_temps",
                                "level": 1,
                                "appLock": None,
                                "deleteContentsOnly": False,
                                "minAgeSeconds": None,
                                "custom": False,
                                "enabled": tid not in self._disabled_builtin_ids,
                            }
                        )

                # Tier 3: Dev artifacts ONLY when inactive >= dev_inactive_days, no running proc, clean Git
                artifact_dirs = [
                    project_dir / name
                    for name in DEV_ARTIFACT_DIR_NAMES
                    if (project_dir / name).is_dir() and not (project_dir / name).is_symlink()
                ]
                if not artifact_dirs:
                    continue

                if _has_running_process_in_project(project_dir, running_cwds):
                    continue
                if not _is_git_clean(project_dir):
                    continue
                latest_mtime = _latest_project_mtime(
                    project_dir, set(DEV_ARTIFACT_DIR_NAMES)
                )
                if latest_mtime > inactivity_cutoff:
                    continue

                for art_dir in artifact_dirs:
                    tid = f"devart-{project_dir.name.lower()}-{art_dir.name.lower()}"
                    targets.append(
                        {
                            "id": tid,
                            "label": f"{project_dir.name}/{art_dir.name}",
                            "path": str(art_dir),
                            "tier": "dev_artifacts",
                            "level": 2,
                            "appLock": None,
                            "deleteContentsOnly": False,
                            "minAgeSeconds": None,
                            "custom": False,
                            "enabled": tid not in self._disabled_builtin_ids,
                        }
                    )

        return targets

    def _get_all_target_specs(self) -> list[dict[str, Any]]:
        specs = self._discover_builtin_targets()
        seen_paths: set[str] = {str(s["path"]).lower() for s in specs}
        for custom in self._custom_targets:
            p_low = str(custom["path"]).lower()
            if p_low in seen_paths:
                continue
            tier: StorageTier = custom.get("tier", "safe_temps")
            specs.append(
                {
                    "id": custom["id"],
                    "label": custom["label"],
                    "path": custom["path"],
                    "tier": tier,
                    "level": 2 if tier == "dev_artifacts" else 1,
                    "appLock": None,
                    "deleteContentsOnly": True,
                    "minAgeSeconds": None,
                    "custom": True,
                    "enabled": bool(custom.get("enabled", True)),
                }
            )
            seen_paths.add(p_low)
        return specs

    def _read_disk_usage(self) -> dict[str, Any]:
        drive = "C:\\" if os.name == "nt" else "/"
        try:
            usage = self._disk_usage_provider(drive)
            total_gb = _bytes_to_gb(int(usage.total))
            used_gb = _bytes_to_gb(int(usage.used))
            free_gb = _bytes_to_gb(int(usage.free))
            used_pct = round(float(usage.percent), 1)
        except Exception:
            total_gb = 0.0
            used_gb = 0.0
            free_gb = 0.0
            used_pct = 0.0

        return {
            "drive": drive,
            "totalGb": total_gb,
            "usedGb": used_gb,
            "freeGb": free_gb,
            "usedPercent": used_pct,
            "thresholdGb": self._low_disk_threshold_gb,
        }

    def _scan_sync(self, jellyfin_status: dict[str, Any]) -> dict[str, Any]:
        disk = self._read_disk_usage()
        proc_override = (
            self._process_names_provider()
            if self._process_names_provider is not None
            else None
        )
        running_media = detect_running_media_apps(proc_override)
        specs = self._get_all_target_specs()

        scanned_targets: list[dict[str, Any]] = []
        bytes_by_tier: dict[StorageTier, int] = {
            "media_caches": 0,
            "safe_temps": 0,
            "dev_artifacts": 0,
        }
        now_ts = time.time()

        for spec in specs:
            raw_path = str(spec["path"])
            dangerous, danger_reason = is_dangerous_path(raw_path)
            path_obj = Path(raw_path)
            exists = (not dangerous) and path_obj.exists()
            size_bytes = 0
            file_count = 0

            if exists:
                size_bytes, file_count = measure_directory_bytes(
                    path_obj,
                    min_age_seconds=spec.get("minAgeSeconds"),
                    now_ts=now_ts,
                )

            app_lock = spec.get("appLock")
            locked_reason: Optional[str] = None
            if dangerous:
                locked_reason = danger_reason or "Ruta bloqueada"
            elif app_lock and app_lock in running_media:
                locked_reason = "app_running"

            tier: StorageTier = spec["tier"]
            if spec["enabled"] and not dangerous and locked_reason is None:
                bytes_by_tier[tier] += size_bytes

            # Keep custom targets, existing targets, or core Tier 1/2 entries visible
            if spec["custom"] or exists or tier == "media_caches" or spec["id"] == "windows-temp-24h":
                scanned_targets.append(
                    {
                        "id": spec["id"],
                        "label": spec["label"],
                        "path": raw_path,
                        "tier": tier,
                        "level": int(spec["level"]),
                        "exists": exists,
                        "enabled": bool(spec["enabled"]),
                        "custom": bool(spec["custom"]),
                        "bytes": size_bytes,
                        "sizeMb": _bytes_to_mb(size_bytes),
                        "fileCount": file_count,
                        "appLock": app_lock,
                        "lockedReason": locked_reason,
                    }
                )

        # Include virtual Jellyfin cache/transcode task target when Jellyfin is enabled
        if jellyfin_status.get("enabled"):
            jf_locked = (
                "active_transcodes"
                if int(jellyfin_status.get("activeTranscodes", 0)) > 0
                else ("offline" if not jellyfin_status.get("online") else None)
            )
            scanned_targets.append(
                {
                    "id": "jellyfin-native-tasks",
                    "label": "Jellyfin Transcode + Cache",
                    "path": "API /ScheduledTasks",
                    "tier": "media_caches",
                    "level": 1,
                    "exists": bool(jellyfin_status.get("online")),
                    "enabled": "jellyfin-native-tasks" not in self._disabled_builtin_ids,
                    "custom": False,
                    "bytes": 0,
                    "sizeMb": 0.0,
                    "fileCount": 0,
                    "appLock": "jellyfin",
                    "lockedReason": jf_locked,
                }
            )

        total_reclaimable = sum(bytes_by_tier.values())
        low_disk_alert = bool(
            disk["totalGb"] > 0 and disk["freeGb"] < self._low_disk_threshold_gb
        )

        return {
            "disk": disk,
            "lowDiskAlert": low_disk_alert,
            "reclaimableBytes": total_reclaimable,
            "reclaimableMb": _bytes_to_mb(total_reclaimable),
            "reclaimableGb": _bytes_to_gb(total_reclaimable),
            "reclaimableMbByCategory": {
                tier: _bytes_to_mb(b) for tier, b in bytes_by_tier.items()
            },
            "devInactiveDays": self._dev_inactive_days,
            "runningMediaApps": sorted(running_media),
            "jellyfin": jellyfin_status,
            "targets": scanned_targets,
            "scannedAt": time.strftime("%Y-%m-%d %H:%M:%S"),
        }

    async def scan(self, *, publish: bool = False) -> dict[str, Any]:
        self.sync_from_runtime_settings()
        jellyfin_status = await self.jellyfin.get_status()
        result = await asyncio.to_thread(self._scan_sync, jellyfin_status)
        self._last_scan = result
        if publish:
            await self.event_bus.publish(
                "storage_updated",
                {"storage": result, "lowDiskAlert": result["lowDiskAlert"]},
            )
        return result

    async def add_custom_target(
        self,
        *,
        label: str,
        path: str,
        tier: StorageTier = "safe_temps",
    ) -> dict[str, Any]:
        clean_label = label.strip()
        clean_path = path.strip()
        if not clean_label:
            raise ValueError("El nombre de la carpeta es obligatorio.")
        if not clean_path:
            raise ValueError("La ruta de la carpeta es obligatoria.")
        if tier not in VALID_TIERS:
            raise ValueError(f"Categoría inválida: {tier}")

        dangerous, reason = is_dangerous_path(clean_path)
        if dangerous:
            raise PermissionError(reason or "Ruta bloqueada por política de seguridad.")

        resolved_str = str(Path(clean_path).resolve())
        if any(
            str(Path(t["path"]).resolve()).lower() == resolved_str.lower()
            for t in self._custom_targets
        ):
            raise ValueError("Esta carpeta ya está registrada.")

        target_id = f"custom-{uuid.uuid4().hex[:8]}"
        self._custom_targets.append(
            {
                "id": target_id,
                "label": clean_label[:80],
                "path": resolved_str,
                "tier": tier,
                "enabled": True,
                "custom": True,
            }
        )
        await self._save_persisted_state()
        return await self.scan(publish=True)

    async def toggle_target(self, target_id: str, enabled: Optional[bool] = None) -> dict[str, Any]:
        for item in self._custom_targets:
            if item["id"] == target_id:
                item["enabled"] = (not item["enabled"]) if enabled is None else bool(enabled)
                await self._save_persisted_state()
                return await self.scan(publish=True)

        if enabled is None:
            if target_id in self._disabled_builtin_ids:
                self._disabled_builtin_ids.remove(target_id)
            else:
                self._disabled_builtin_ids.add(target_id)
        elif enabled:
            self._disabled_builtin_ids.discard(target_id)
        else:
            self._disabled_builtin_ids.add(target_id)

        await self._save_persisted_state()
        return await self.scan(publish=True)

    async def delete_custom_target(self, target_id: str) -> dict[str, Any]:
        before = len(self._custom_targets)
        self._custom_targets = [
            item for item in self._custom_targets if item["id"] != target_id
        ]
        if len(self._custom_targets) == before:
            raise KeyError(f"Objetivo personalizado no encontrado: {target_id}")
        await self._save_persisted_state()
        return await self.scan(publish=True)

    def _clean_filesystem_sync(
        self,
        *,
        categories: list[StorageTier],
        target_ids: Optional[list[str]],
        confirm_dev_artifacts: bool,
    ) -> dict[str, Any]:
        requested_tiers = {c for c in categories if c in VALID_TIERS}
        specs = self._get_all_target_specs()

        if target_ids is not None:
            id_set = set(target_ids)
            selected = [s for s in specs if s["id"] in id_set]
        else:
            selected = [
                s for s in specs if s["tier"] in requested_tiers and bool(s["enabled"])
            ]

        # Enforce Level 2 explicit confirmation for Tier 3 (dev_artifacts)
        has_dev_artifact = ("dev_artifacts" in requested_tiers) or any(
            s["tier"] == "dev_artifacts" for s in selected
        )
        if has_dev_artifact and not confirm_dev_artifacts:
            raise PermissionError(
                "Limpiar dev_artifacts requiere confirmación explícita (Nivel 2)."
            )

        proc_override = (
            self._process_names_provider()
            if self._process_names_provider is not None
            else None
        )
        running_media = detect_running_media_apps(proc_override)

        total_freed = 0
        total_deleted = 0
        total_skipped = 0
        results: list[dict[str, Any]] = []

        for spec in selected:
            raw_path = str(spec["path"])
            dangerous, danger_reason = is_dangerous_path(raw_path)
            if dangerous:
                total_skipped += 1
                results.append(
                    {
                        "id": spec["id"],
                        "label": spec["label"],
                        "tier": spec["tier"],
                        "freedBytes": 0,
                        "deletedCount": 0,
                        "skippedCount": 1,
                        "skipped": "dangerous_path",
                        "detail": danger_reason,
                    }
                )
                continue

            app_lock = spec.get("appLock")
            if app_lock and app_lock in running_media:
                total_skipped += 1
                results.append(
                    {
                        "id": spec["id"],
                        "label": spec["label"],
                        "tier": spec["tier"],
                        "freedBytes": 0,
                        "deletedCount": 0,
                        "skippedCount": 1,
                        "skipped": "app_running",
                        "detail": f"{app_lock.capitalize()} en ejecución",
                    }
                )
                continue

            stats = clean_path_safely(
                Path(raw_path),
                delete_contents_only=bool(spec.get("deleteContentsOnly", True)),
                min_age_seconds=spec.get("minAgeSeconds"),
            )
            total_freed += stats["freedBytes"]
            total_deleted += stats["deletedCount"]
            total_skipped += stats["skippedCount"]
            results.append(
                {
                    "id": spec["id"],
                    "label": spec["label"],
                    "tier": spec["tier"],
                    "freedBytes": stats["freedBytes"],
                    "deletedCount": stats["deletedCount"],
                    "skippedCount": stats["skippedCount"],
                    "skipped": None,
                    "detail": None,
                }
            )

        return {
            "freedBytes": total_freed,
            "freedMb": _bytes_to_mb(total_freed),
            "deletedCount": total_deleted,
            "skippedCount": total_skipped,
            "results": results,
        }

    async def clean(
        self,
        *,
        categories: Optional[list[str]] = None,
        target_ids: Optional[list[str]] = None,
        confirm_dev_artifacts: bool = False,
        include_jellyfin: bool = True,
    ) -> dict[str, Any]:
        self.sync_from_runtime_settings()
        valid_categories: list[StorageTier] = [
            c for c in (categories or list(SAFE_CLEAN_TIERS)) if c in VALID_TIERS  # type: ignore[misc]
        ]
        if not valid_categories and target_ids is None:
            valid_categories = list(SAFE_CLEAN_TIERS)

        fs_report = await asyncio.to_thread(
            self._clean_filesystem_sync,
            categories=valid_categories,
            target_ids=target_ids,
            confirm_dev_artifacts=confirm_dev_artifacts,
        )

        # Trigger Jellyfin official maintenance tasks if media_caches or explicit jellyfin target selected
        wants_jellyfin = include_jellyfin and (
            (target_ids is None and "media_caches" in valid_categories)
            or (target_ids is not None and "jellyfin-native-tasks" in target_ids)
        )
        jellyfin_result: Optional[dict[str, Any]] = None
        if wants_jellyfin and self.jellyfin._enabled:
            jellyfin_result = await self.jellyfin.trigger_cleanup_tasks()
            if jellyfin_result.get("skipped") == "active_transcodes":
                fs_report["skippedCount"] += 1
            fs_report["results"].append(
                {
                    "id": "jellyfin-native-tasks",
                    "label": "Jellyfin Transcode + Cache",
                    "tier": "media_caches",
                    "freedBytes": 0,
                    "deletedCount": len(jellyfin_result.get("triggeredTasks", [])),
                    "skippedCount": 1 if jellyfin_result.get("skipped") else 0,
                    "skipped": jellyfin_result.get("skipped"),
                    "detail": jellyfin_result.get("message"),
                }
            )

        updated_scan = await self.scan(publish=True)
        return {
            "ok": True,
            "freedBytes": fs_report["freedBytes"],
            "freedMb": fs_report["freedMb"],
            "deletedCount": fs_report["deletedCount"],
            "skippedCount": fs_report["skippedCount"],
            "results": fs_report["results"],
            "jellyfin": jellyfin_result,
            "storage": updated_scan,
        }
