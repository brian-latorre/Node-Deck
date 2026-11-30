from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any, Optional

from app.config import DEFAULT_SCAN_ROOTS, Settings
from app.core.database import Database
from app.core.event_bus import EventBus

SETTINGS_KV_KEY = "runtime_settings_v1"
WINDOW_BOUNDS_KV_KEY = "window_bounds_v1"

DEFAULT_MCP_DIR = r"C:\Dev\Tools\mcps"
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
    """Prefers C:\\Dev\\Tools\\mcps, falling back to C:\\Dev\\Tools\\msps if that exists."""
    primary = Path(DEFAULT_MCP_DIR)
    alt = Path(ALT_MCP_DIR)
    if primary.exists():
        return str(primary)
    if alt.exists():
        return str(alt)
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
    """Persists flexible runtime paths, UI preferences, and window bounds in SQLite."""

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
        if row is not None:
            try:
                saved = json.loads(str(row["value_json"]))
                if isinstance(saved, dict):
                    merged = self._build_defaults()
                    for key in merged:
                        if key in saved and saved[key] is not None:
                            merged[key] = saved[key]
                    if str(merged.get("theme")) not in VALID_THEMES:
                        merged["theme"] = DEFAULT_THEME
                    self._state = merged
            except json.JSONDecodeError:
                pass
        self._apply_to_config()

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

        await self.db.execute(
            """
            INSERT INTO kv_state (key, value_json) VALUES (?, ?)
            ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
            """,
            (SETTINGS_KV_KEY, json.dumps(self._state, ensure_ascii=False)),
        )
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
