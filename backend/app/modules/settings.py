from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any, Optional

from app.config import DEFAULT_SCAN_ROOTS, Settings
from app.core.database import Database
from app.core.event_bus import EventBus
from app.core.local_config import (
    ensure_local_config_file,
    get_local_config_status,
    load_local_overrides,
    save_local_overrides,
)

SETTINGS_KV_KEY = "runtime_settings_v1"
WINDOW_BOUNDS_KV_KEY = "window_bounds_v1"
LOCAL_CONFIG_MTIME_KV_KEY = "local_config_mtime_v1"
MCPS_ROOT_MIGRATED_KV_KEY = "mcps_root_migrated_v1"

DEFAULT_MCP_DIR = r"C:\Dev\Tools\MCPs"
ALT_MCP_DIR_LOWER = r"C:\Dev\Tools\mcps"
ALT_MCP_DIR = r"C:\Dev\Tools\msps"
DEFAULT_SCRIPTS_DIR = r"C:\Dev\Tools\Scripts"

VALID_THEMES = (
    "plum-rose",
    "obsidian-graphite",
    "midnight-indigo",
    "alabaster-plum",
    "paper-minimal",
)
DEFAULT_THEME = "plum-rose"


def detect_default_mcp_dir() -> str:
    """Prefers C:\\Dev\\Tools\\MCPs, falling back to mcps/msps if present."""
    for candidate in (Path(DEFAULT_MCP_DIR), Path(ALT_MCP_DIR_LOWER), Path(ALT_MCP_DIR)):
        if candidate.exists():
            return str(candidate)
    return DEFAULT_MCP_DIR


def detect_default_mcp_switch_script() -> str:
    """Searches C:\\Dev\\Tools\\Scripts for mcp_switch*.py if present."""
    scripts_dir = Path(DEFAULT_SCRIPTS_DIR)
    if scripts_dir.exists() and scripts_dir.is_dir():
        for pattern in ("mcp_switch.py", "mcp_switcher.py", "*mcp*switch*.py"):
            matches = sorted(scripts_dir.glob(pattern))
            if matches:
                return str(matches[0])
    return str(scripts_dir / "mcp_switch.py")


def detect_default_client_config_path() -> str:
    """Finds common Windows AI host MCP config JSON files if already present."""
    candidates: list[Path] = []
    appdata = os.environ.get("APPDATA")
    if appdata:
        candidates.append(Path(appdata) / "Claude" / "claude_desktop_config.json")
    home = Path.home()
    candidates.extend(
        [
            home / ".gemini" / "antigravity" / "mcp_config.json",
            home / ".cursor" / "mcp.json",
            home / ".claude.json",
        ]
    )
    for candidate in candidates:
        if candidate.exists() and candidate.is_file():
            return str(candidate)
    return ""


class RuntimeSettingsManager:
    """Persists flexible runtime paths, UI preferences, and window bounds in SQLite + nodedeck.local.json."""

    def __init__(
        self,
        *,
        settings: Settings,
        db: Database,
        event_bus: EventBus,
        local_config_path: Optional[Path] = None,
    ) -> None:
        self.settings = settings
        self.db = db
        self.event_bus = event_bus
        self._local_config_path = local_config_path
        self._local_overrides: dict[str, Any] = {}
        self._state: dict[str, Any] = self._build_defaults()

    def _build_defaults(self) -> dict[str, Any]:
        return {
            "mcpDirectory": str(self.settings.mcp_directory or detect_default_mcp_dir()),
            "mcpSwitchScript": str(
                self.settings.mcp_switch_script or detect_default_mcp_switch_script()
            ),
            "mcpClientConfigPath": str(
                self.settings.mcp_client_config_path or detect_default_client_config_path()
            ),
            "scriptsDir": str(self.settings.scripts_dir or DEFAULT_SCRIPTS_DIR),
            "transcriptPath": (
                str(self.settings.transcript_path)
                if self.settings.transcript_path is not None
                else ""
            ),
            "scanRoots": list(self.settings.scan_roots or DEFAULT_SCAN_ROOTS),
            "obsidianDailyDir": (
                str(self.settings.obsidian_daily_dir)
                if self.settings.obsidian_daily_dir is not None
                else ""
            ),
            "hideCareerBar": False,
            "theme": DEFAULT_THEME,
            "jellyfinUrl": "http://127.0.0.1:8096",
            "jellyfinApiKey": "",
            "jellyfinEnabled": False,
            "lowDiskThresholdGb": 20,
            "devInactiveDays": 30,
        }

    async def initialize(self) -> None:
        row = await self.db.fetchone(
            "SELECT value_json FROM kv_state WHERE key = ?",
            (SETTINGS_KV_KEY,),
        )
        has_saved_db = False
        if row is not None:
            try:
                saved = json.loads(str(row["value_json"]))
                if isinstance(saved, dict):
                    has_saved_db = True
                    merged = self._build_defaults()
                    for key in merged:
                        if key in saved and saved[key] is not None:
                            merged[key] = saved[key]
                    if str(merged.get("theme")) not in VALID_THEMES:
                        merged["theme"] = DEFAULT_THEME
                    self._state = merged
            except json.JSONDecodeError:
                pass

        # One-time migration for existing SQLite databases that predate C:\Dev\Tools\MCPs in scanRoots
        migrated_row = await self.db.fetchone(
            "SELECT value_json FROM kv_state WHERE key = ?",
            (MCPS_ROOT_MIGRATED_KV_KEY,),
        )
        if migrated_row is None:
            current_roots = list(self._state.get("scanRoots") or [])
            mcp_root = str(self._state.get("mcpDirectory") or DEFAULT_MCP_DIR).strip() or DEFAULT_MCP_DIR
            lower_roots = {r.lower().rstrip("\\/") for r in current_roots}
            if mcp_root.lower().rstrip("\\/") not in lower_roots and DEFAULT_MCP_DIR.lower() not in lower_roots:
                current_roots.append(mcp_root)
                self._state["scanRoots"] = current_roots
                if has_saved_db:
                    await self._persist_state_only()
            await self.db.execute(
                """
                INSERT INTO kv_state (key, value_json) VALUES (?, ?)
                ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
                """,
                (MCPS_ROOT_MIGRATED_KV_KEY, json.dumps({"migrated": True})),
            )

        await self._sync_local_overrides(force=not has_saved_db)
        self._apply_to_config()

    async def _persist_state_only(self) -> None:
        await self.db.execute(
            """
            INSERT INTO kv_state (key, value_json) VALUES (?, ?)
            ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
            """,
            (SETTINGS_KV_KEY, json.dumps(self._state, ensure_ascii=False)),
        )

    async def _sync_local_overrides(self, *, force: bool = False) -> bool:
        """Applies conflict-free nodedeck.local.json overrides when newer than last sync."""
        overrides, _, file_mtime = load_local_overrides(self._local_config_path)
        self._local_overrides = overrides

        # Always apply non-SQLite extension fields from nodedeck.local.json
        self.settings.mcp_client_config_paths = list(overrides.get("mcpClientConfigPaths", []))
        self.settings.extra_services = list(overrides.get("extraServices", []))
        self.settings.extra_mcp_servers = dict(overrides.get("extraMcpServers", {}))
        self.settings.agent_process_patterns = list(overrides.get("agentProcessPatterns", []))
        if "scanDepth" in overrides:
            self.settings.scan_depth = int(overrides["scanDepth"])

        if not overrides or file_mtime <= 0:
            return False

        last_mtime = 0.0
        mtime_row = await self.db.fetchone(
            "SELECT value_json FROM kv_state WHERE key = ?",
            (LOCAL_CONFIG_MTIME_KV_KEY,),
        )
        if mtime_row is not None:
            try:
                last_mtime = float(json.loads(str(mtime_row["value_json"])).get("mtime", 0.0))
            except (ValueError, TypeError, json.JSONDecodeError):
                last_mtime = 0.0

        if not force and file_mtime <= last_mtime:
            return False

        applied = False
        for key in (
            "mcpDirectory",
            "mcpSwitchScript",
            "mcpClientConfigPath",
            "scriptsDir",
            "transcriptPath",
            "obsidianDailyDir",
            "jellyfinUrl",
            "jellyfinApiKey",
            "hideCareerBar",
            "jellyfinEnabled",
            "lowDiskThresholdGb",
            "devInactiveDays",
            "scanRoots",
        ):
            if key in overrides and overrides[key] is not None:
                # Don't clobber existing non-empty value with blank string from template unless explicitly populated
                if isinstance(overrides[key], str) and not overrides[key].strip() and str(self._state.get(key, "")).strip():
                    continue
                self._state[key] = overrides[key]
                applied = True

        if "theme" in overrides and str(overrides["theme"]) in VALID_THEMES:
            self._state["theme"] = str(overrides["theme"])
            applied = True

        await self._persist_state_only()
        await self.db.execute(
            """
            INSERT INTO kv_state (key, value_json) VALUES (?, ?)
            ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
            """,
            (LOCAL_CONFIG_MTIME_KV_KEY, json.dumps({"mtime": file_mtime})),
        )
        return applied

    async def reload_local_overrides(self) -> dict[str, Any]:
        """Forces an immediate reload of nodedeck.local.json into runtime Settings & SQLite."""
        await self._sync_local_overrides(force=True)
        self._apply_to_config()
        await self.event_bus.publish(
            "settings_updated",
            {
                "settings": self.get_settings(),
                "hideCareerBar": self._state["hideCareerBar"],
            },
        )
        return self.get_local_config_info()

    def get_local_config_info(self) -> dict[str, Any]:
        return get_local_config_status(path=self._local_config_path)

    def ensure_local_config_exists(self) -> dict[str, Any]:
        """Creates nodedeck.local.json seeded with current settings if it does not exist yet."""
        if self._local_config_path is not None:
            if not self._local_config_path.exists():
                save_local_overrides(self.get_settings(), self._local_config_path)
            return get_local_config_status(path=self._local_config_path)

        defaults = {
            **self.get_settings(),
            "scanDepth": self.settings.scan_depth,
            "mcpClientConfigPaths": list(self.settings.mcp_client_config_paths),
            "extraServices": list(self.settings.extra_services),
            "extraMcpServers": dict(self.settings.extra_mcp_servers),
            "agentProcessPatterns": list(self.settings.agent_process_patterns),
        }
        ensure_local_config_file(defaults=defaults)
        return self.get_local_config_info()

    def _apply_to_config(self) -> None:
        mcp_dir = str(self._state.get("mcpDirectory") or "").strip()
        self.settings.mcp_directory = Path(mcp_dir) if mcp_dir else None

        switch_script = str(self._state.get("mcpSwitchScript") or "").strip()
        self.settings.mcp_switch_script = Path(switch_script) if switch_script else None

        client_cfg = str(self._state.get("mcpClientConfigPath") or "").strip()
        self.settings.mcp_client_config_path = Path(client_cfg) if client_cfg else None

        scripts_dir = str(self._state.get("scriptsDir") or "").strip()
        self.settings.scripts_dir = Path(scripts_dir) if scripts_dir else None

        transcript = str(self._state.get("transcriptPath") or "").strip()
        self.settings.transcript_path = Path(transcript) if transcript else None

        obsidian = str(self._state.get("obsidianDailyDir") or "").strip()
        self.settings.obsidian_daily_dir = Path(obsidian) if obsidian else None

        roots = self._state.get("scanRoots")
        if isinstance(roots, list):
            cleaned_roots = [str(r).strip() for r in roots if str(r).strip()]
            if cleaned_roots:
                self.settings.scan_roots = cleaned_roots

    def get_settings(self) -> dict[str, Any]:
        theme = str(self._state.get("theme", DEFAULT_THEME))
        if theme not in VALID_THEMES:
            theme = DEFAULT_THEME
        return {
            "mcpDirectory": str(self._state.get("mcpDirectory", "")),
            "mcpSwitchScript": str(self._state.get("mcpSwitchScript", "")),
            "mcpClientConfigPath": str(self._state.get("mcpClientConfigPath", "")),
            "scriptsDir": str(self._state.get("scriptsDir", DEFAULT_SCRIPTS_DIR)),
            "transcriptPath": str(self._state.get("transcriptPath", "")),
            "scanRoots": list(self._state.get("scanRoots", [])),
            "obsidianDailyDir": str(self._state.get("obsidianDailyDir", "")),
            "hideCareerBar": bool(self._state.get("hideCareerBar", False)),
            "theme": theme,
            "jellyfinUrl": str(self._state.get("jellyfinUrl", "http://127.0.0.1:8096")),
            "jellyfinApiKey": str(self._state.get("jellyfinApiKey", "")),
            "jellyfinEnabled": bool(self._state.get("jellyfinEnabled", False)),
            "lowDiskThresholdGb": int(self._state.get("lowDiskThresholdGb", 20)),
            "devInactiveDays": int(self._state.get("devInactiveDays", 30)),
        }

    async def update_settings(self, patch: dict[str, Any]) -> dict[str, Any]:
        next_state = self.get_settings()

        for str_key in (
            "mcpDirectory",
            "mcpSwitchScript",
            "mcpClientConfigPath",
            "scriptsDir",
            "transcriptPath",
            "obsidianDailyDir",
            "jellyfinApiKey",
        ):
            if str_key in patch and patch[str_key] is not None:
                next_state[str_key] = str(patch[str_key]).strip()

        if "jellyfinUrl" in patch and patch["jellyfinUrl"] is not None:
            raw_jf = str(patch["jellyfinUrl"]).strip()
            if raw_jf:
                from app.modules.jellyfin import validate_jellyfin_url

                next_state["jellyfinUrl"] = validate_jellyfin_url(raw_jf)
            else:
                next_state["jellyfinUrl"] = ""

        if "jellyfinEnabled" in patch and patch["jellyfinEnabled"] is not None:
            next_state["jellyfinEnabled"] = bool(patch["jellyfinEnabled"])

        if "lowDiskThresholdGb" in patch and patch["lowDiskThresholdGb"] is not None:
            next_state["lowDiskThresholdGb"] = max(
                1, min(500, int(patch["lowDiskThresholdGb"]))
            )

        if "devInactiveDays" in patch and patch["devInactiveDays"] is not None:
            next_state["devInactiveDays"] = max(
                1, min(365, int(patch["devInactiveDays"]))
            )

        if "scanRoots" in patch and isinstance(patch["scanRoots"], list):
            next_state["scanRoots"] = [
                str(item).strip() for item in patch["scanRoots"] if str(item).strip()
            ]

        if "hideCareerBar" in patch and patch["hideCareerBar"] is not None:
            next_state["hideCareerBar"] = bool(patch["hideCareerBar"])

        if "theme" in patch and patch["theme"] is not None:
            candidate_theme = str(patch["theme"]).strip()
            if candidate_theme in VALID_THEMES:
                next_state["theme"] = candidate_theme

        self._state = next_state
        self._apply_to_config()

        await self._persist_state_only()
        await self.event_bus.publish(
            "settings_updated",
            {
                "settings": self.get_settings(),
                "hideCareerBar": self._state["hideCareerBar"],
            },
        )
        return self.get_settings()

    def validate_paths(self, candidate: Optional[dict[str, Any]] = None) -> list[dict[str, Any]]:
        """Checks every configured path on disk and returns green/amber status."""
        cfg = candidate if candidate is not None else self.get_settings()
        checks: list[dict[str, Any]] = []

        def _check_entry(
            key: str,
            label: str,
            raw_path: str,
            expect: str,
            optional: bool = False,
        ) -> None:
            clean = raw_path.strip()
            if not clean:
                checks.append(
                    {
                        "key": key,
                        "label": label,
                        "path": "",
                        "status": "empty" if optional else "missing",
                        "detail": "Opcional" if optional else "Sin configurar",
                    }
                )
                return

            target = Path(clean)
            if expect == "dir":
                if target.exists() and target.is_dir():
                    try:
                        item_count = sum(1 for _ in target.iterdir())
                    except OSError:
                        item_count = 0
                    checks.append(
                        {
                            "key": key,
                            "label": label,
                            "path": clean,
                            "status": "ok",
                            "detail": f"{item_count} elementos",
                        }
                    )
                else:
                    checks.append(
                        {
                            "key": key,
                            "label": label,
                            "path": clean,
                            "status": "missing",
                            "detail": "Carpeta no encontrada",
                        }
                    )
            else:
                if target.exists() and target.is_file():
                    size_kb = max(1, target.stat().st_size // 1024)
                    checks.append(
                        {
                            "key": key,
                            "label": label,
                            "path": clean,
                            "status": "ok",
                            "detail": f"Activo ({size_kb} KB)",
                        }
                    )
                else:
                    checks.append(
                        {
                            "key": key,
                            "label": label,
                            "path": clean,
                            "status": "missing",
                            "detail": "Archivo no encontrado",
                        }
                    )

        _check_entry("mcpDirectory", "Carpeta MCP", str(cfg.get("mcpDirectory", "")), "dir")
        _check_entry(
            "scriptsDir",
            "Carpeta Scripts",
            str(cfg.get("scriptsDir", "")),
            "dir",
            optional=True,
        )
        _check_entry(
            "mcpSwitchScript",
            "Script MCP Switch",
            str(cfg.get("mcpSwitchScript", "")),
            "file",
            optional=True,
        )
        _check_entry(
            "mcpClientConfigPath",
            "Config JSON cliente MCP",
            str(cfg.get("mcpClientConfigPath", "")),
            "file",
            optional=True,
        )
        _check_entry(
            "transcriptPath",
            "Logs JSONL telemetría",
            str(cfg.get("transcriptPath", "")),
            "file",
            optional=True,
        )
        _check_entry(
            "obsidianDailyDir",
            "Obsidian Daily",
            str(cfg.get("obsidianDailyDir", "")),
            "dir",
            optional=True,
        )

        roots = cfg.get("scanRoots") or []
        if not roots:
            checks.append(
                {
                    "key": "scanRoots",
                    "label": "Raíces de proyectos",
                    "path": "",
                    "status": "missing",
                    "detail": "Sin rutas configuradas",
                }
            )
        else:
            existing = sum(1 for r in roots if Path(str(r)).is_dir())
            checks.append(
                {
                    "key": "scanRoots",
                    "label": "Raíces de proyectos",
                    "path": ", ".join(str(r) for r in roots),
                    "status": "ok" if existing == len(roots) else "missing",
                    "detail": f"{existing}/{len(roots)} accesibles",
                }
            )

        return checks

    async def load_window_bounds(self) -> Optional[dict[str, int]]:
        row = await self.db.fetchone(
            "SELECT value_json FROM kv_state WHERE key = ?",
            (WINDOW_BOUNDS_KV_KEY,),
        )
        if row is None:
            return None
        try:
            data = json.loads(str(row["value_json"]))
            if all(k in data for k in ("x", "y", "width", "height")):
                return {
                    "x": int(data["x"]),
                    "y": int(data["y"]),
                    "width": max(640, int(data["width"])),
                    "height": max(520, int(data["height"])),
                }
        except (ValueError, TypeError, json.JSONDecodeError):
            return None
        return None

    async def save_window_bounds(self, x: int, y: int, width: int, height: int) -> None:
        payload = {
            "x": int(x),
            "y": int(y),
            "width": max(640, int(width)),
            "height": max(520, int(height)),
        }
        await self.db.execute(
            """
            INSERT INTO kv_state (key, value_json) VALUES (?, ?)
            ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
            """,
            (WINDOW_BOUNDS_KV_KEY, json.dumps(payload)),
        )
