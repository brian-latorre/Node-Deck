from __future__ import annotations

import json
import logging
import os
import re
import uuid
from pathlib import Path
from typing import Any, Callable, Optional

from app.config import Settings
from app.core.database import Database
from app.core.event_bus import EventBus

logger = logging.getLogger("nodedeck.mcp_manager")

MCP_PROFILES_KV_KEY = "mcp_profiles_v1"

# Heuristic patterns to extract real host config JSON path(s) from mcp_switch*.py
_CONFIG_PATH_PATTERNS = (
    re.compile(r"""["']([^"']*claude_desktop_config\.json)["']""", re.IGNORECASE),
    re.compile(r"""["']([^"']*mcp_config\.json)["']""", re.IGNORECASE),
    re.compile(r"""["']([^"']*mcp\.json)["']""", re.IGNORECASE),
)

_DISABLED_STORE_PATTERNS = (
    re.compile(r"""["']([^"']*disabled[^"']*\.json)["']""", re.IGNORECASE),
    re.compile(r"""["']([^"']*backup[^"']*\.json)["']""", re.IGNORECASE),
)


def _slugify(value: str) -> str:
    slug = re.sub(r"[^a-z0-9_-]+", "-", value.strip().lower()).strip("-")
    return slug or f"mcp-{uuid.uuid4().hex[:6]}"


def _expand_path_str(raw: str) -> Optional[Path]:
    text = raw.strip()
    if not text:
        return None
    expanded = os.path.expandvars(os.path.expanduser(text))
    try:
        return Path(expanded)
    except OSError:
        return None


def inspect_switch_script(script_path: Optional[Path]) -> dict[str, Any]:
    """Reads user's mcp_switch*.py (read-only) to discover client config & disabled store paths."""
    result: dict[str, Any] = {
        "scriptExists": False,
        "clientConfigPath": None,
        "disabledStorePath": None,
        "detectedNames": [],
    }
    if script_path is None or not script_path.exists() or not script_path.is_file():
        return result

    result["scriptExists"] = True
    try:
        source = script_path.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return result

    for pattern in _CONFIG_PATH_PATTERNS:
        match = pattern.search(source)
        if match:
            candidate = _expand_path_str(match.group(1))
            if candidate is not None:
                # Resolve relative filenames inside standard host dirs or script dir
                if not candidate.is_absolute():
                    appdata = os.environ.get("APPDATA")
                    if "claude_desktop_config" in candidate.name.lower() and appdata:
                        candidate = Path(appdata) / "Claude" / candidate.name
                    elif "antigravity" in source.lower():
                        candidate = Path.home() / ".gemini" / "antigravity" / candidate.name
                    elif "cursor" in source.lower():
                        candidate = Path.home() / ".cursor" / candidate.name
                    else:
                        candidate = script_path.parent / candidate
                result["clientConfigPath"] = candidate
                break

    for pattern in _DISABLED_STORE_PATTERNS:
        match = pattern.search(source)
        if match:
            candidate = _expand_path_str(match.group(1))
            if candidate is not None:
                if not candidate.is_absolute():
                    candidate = script_path.parent / candidate
                result["disabledStorePath"] = candidate
                break

    return result


def _guess_transport(entry: dict[str, Any]) -> str:
    if isinstance(entry.get("url"), str) or isinstance(entry.get("serverUrl"), str):
        return "sse"
    transport = str(entry.get("transport") or entry.get("type") or "stdio").lower()
    return "sse" if transport in ("sse", "http", "streamable-http") else "stdio"


def _estimate_tokens_and_tools(name: str, entry: dict[str, Any]) -> tuple[int, int]:
    """Conservative deterministic estimate when host config doesn't list tool schemas."""
    if isinstance(entry.get("estimatedContextTokens"), int):
        tokens = max(0, int(entry["estimatedContextTokens"]))
    else:
        tokens = 1400
    if isinstance(entry.get("toolsCount"), int):
        tools = max(1, int(entry["toolsCount"]))
    else:
        tools = 8
    low = name.lower()
    if "blender" in low:
        return (2600, 14)
    if "playwright" in low or "browser" in low:
        return (4200, 18)
    return (tokens, tools)


def _infer_directory_mcp_config(entry: Path) -> Optional[tuple[str, dict[str, Any]]]:
    """Infers an MCP server config from a single server folder, or returns None if not an MCP server folder."""
    server_name = entry.name
    manifest_candidates = [
        entry / "mcp.json",
        entry / "mcp_config.json",
        entry / "server.json",
    ]
    for mf in manifest_candidates:
        if mf.is_file():
            try:
                raw = json.loads(mf.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    if isinstance(raw.get("mcpServers"), dict) and raw["mcpServers"]:
                        first_key = next(iter(raw["mcpServers"]))
                        first_val = raw["mcpServers"][first_key]
                        if isinstance(first_val, dict):
                            return str(first_key), {**first_val, "_sourcePath": str(entry)}
                    return server_name, {**raw, "_sourcePath": str(entry)}
            except (OSError, json.JSONDecodeError):
                pass

    py_entry = next(
        (
            p
            for p in (
                entry / "server.py",
                entry / "mcp_server.py",
                entry / "main.py",
                entry / "app.py",
                entry / "src" / "server.py",
                entry / "src" / "main.py",
            )
            if p.is_file()
        ),
        None,
    )
    if py_entry is not None:
        venv_py = entry / ".venv" / "Scripts" / "python.exe"
        if not venv_py.is_file():
            venv_py = entry / ".venv" / "bin" / "python"
        return server_name, {
            "command": str(venv_py) if venv_py.is_file() else "python",
            "args": [str(py_entry)],
            "_sourcePath": str(entry),
        }

    pkg_json = entry / "package.json"
    if pkg_json.is_file():
        node_entry: Optional[Path] = None
        try:
            pkg_data = json.loads(pkg_json.read_text(encoding="utf-8", errors="ignore"))
            if isinstance(pkg_data, dict):
                bin_field = pkg_data.get("bin")
                main_field = pkg_data.get("main")
                rel_candidate: Optional[str] = None
                if isinstance(bin_field, str) and bin_field.strip():
                    rel_candidate = bin_field.strip()
                elif isinstance(bin_field, dict) and bin_field:
                    first_bin = next(iter(bin_field.values()))
                    if isinstance(first_bin, str) and first_bin.strip():
                        rel_candidate = first_bin.strip()
                elif isinstance(main_field, str) and main_field.strip():
                    rel_candidate = main_field.strip()
                if rel_candidate:
                    cand_path = (entry / rel_candidate).resolve()
                    if cand_path.is_file():
                        node_entry = cand_path
        except (OSError, json.JSONDecodeError):
            pass

        if node_entry is None:
            node_entry = next(
                (
                    p
                    for p in (
                        entry / "dist" / "index.js",
                        entry / "build" / "index.js",
                        entry / "index.js",
                        entry / "src" / "index.ts",
                    )
                    if p.is_file()
                ),
                None,
            )

        return server_name, {
            "command": "node",
            "args": [str(node_entry or entry)],
            "_sourcePath": str(entry),
        }

    if (entry / "pyproject.toml").is_file():
        return server_name, {
            "command": "uv",
            "args": ["--directory", str(entry), "run", server_name],
            "_sourcePath": str(entry),
        }

    if (entry / ".git").exists():
        return server_name, {
            "command": str(entry),
            "args": [],
            "_sourcePath": str(entry),
        }

    return None


def _discover_installed_from_directory(mcp_dir: Optional[Path]) -> dict[str, dict[str, Any]]:
    """Scans C:\\Dev\\Tools\\MCPs (or mcps/msps fallback) for real installed MCP servers."""
    discovered: dict[str, dict[str, Any]] = {}
    if mcp_dir is None:
        return discovered

    target_dir = mcp_dir
    if not target_dir.exists() and target_dir.name.lower() in ("mcps", "msps"):
        for alt_name in ("MCPs", "mcps", "msps"):
            alt = target_dir.with_name(alt_name)
            if alt.exists():
                target_dir = alt
                break

    if not target_dir.exists() or not target_dir.is_dir():
        return discovered

    try:
        entries = sorted(target_dir.iterdir(), key=lambda p: p.name.lower())
    except OSError:
        return discovered

    skip_names = {"__pycache__", "node_modules", ".venv", "venv", "dist", "build"}

    for entry in entries:
        if entry.name.startswith(".") or entry.name.lower() in skip_names:
            continue

        # Case 1: Standalone JSON manifest describing one or multiple MCP servers
        if entry.is_file() and entry.suffix.lower() == ".json":
            try:
                raw = json.loads(entry.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                continue
            if isinstance(raw, dict):
                nested = raw.get("mcpServers")
                if isinstance(nested, dict):
                    for srv_name, srv_cfg in nested.items():
                        if isinstance(srv_cfg, dict):
                            discovered[str(srv_name)] = {
                                **srv_cfg,
                                "_sourcePath": str(entry),
                            }
                elif "command" in raw or "url" in raw or "serverUrl" in raw:
                    discovered[entry.stem] = {
                        **raw,
                        "_sourcePath": str(entry),
                    }
            continue

        # Case 2: Standalone Python/JS MCP script directly inside MCPs/
        if entry.is_file() and entry.suffix.lower() in (".py", ".js", ".mjs"):
            runner = "python" if entry.suffix.lower() == ".py" else "node"
            discovered[entry.stem] = {
                "command": runner,
                "args": [str(entry)],
                "_sourcePath": str(entry),
            }
            continue

        # Case 3: Subdirectory representing an installed MCP server package (or 1-level category folder)
        if entry.is_dir():
            direct = _infer_directory_mcp_config(entry)
            if direct is not None:
                srv_name, srv_cfg = direct
                discovered[srv_name] = srv_cfg
                continue

            # If folder has no direct markers, inspect 1-level nested subfolders
            nested_found = False
            try:
                sub_entries = sorted(entry.iterdir(), key=lambda p: p.name.lower())
            except OSError:
                sub_entries = []
            for sub in sub_entries:
                if not sub.is_dir() or sub.name.startswith(".") or sub.name.lower() in skip_names:
                    continue
                nested_match = _infer_directory_mcp_config(sub)
                if nested_match is not None:
                    srv_name, srv_cfg = nested_match
                    discovered[srv_name] = srv_cfg
                    nested_found = True

            if not nested_found:
                discovered[entry.name] = {
                    "command": str(entry),
                    "args": [],
                    "_sourcePath": str(entry),
                }

    return discovered


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(path.suffix + ".tmp")
    tmp_path.write_text(
        json.dumps(payload, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    os.replace(tmp_path, path)


class McpManager:
    """Real environment MCP switcher: zero hardcoded fake servers, editable SQLite profiles."""

    def __init__(
        self,
        *,
        settings: Settings,
        db: Optional[Database] = None,
        event_bus: EventBus,
        active_agents_provider: Callable[[], int],
    ) -> None:
        self.settings = settings
        self.db = db
        self.event_bus = event_bus
        self._active_agents_provider = active_agents_provider

        self._profiles: list[dict[str, Any]] = []
        self._servers: list[dict[str, Any]] = []
        self._server_configs: dict[str, dict[str, Any]] = {}
        self._resolved_client_config: Optional[Path] = None
        self._disabled_store_path: Path = (
            self.settings.mcp_config_path.parent / "mcp_disabled_store.json"
        )
        self._discovery_source: str = "sin-configurar"

    async def initialize(self) -> None:
        await self._load_profiles()
        self.rescan()

    async def _load_profiles(self) -> None:
        if self.db is None:
            self._profiles = []
            return
        row = await self.db.fetchone(
            "SELECT value_json FROM kv_state WHERE key = ?",
            (MCP_PROFILES_KV_KEY,),
        )
        if row is None:
            self._profiles = []
            return
        try:
            loaded = json.loads(str(row["value_json"]))
            if isinstance(loaded, list):
                self._profiles = [
                    {
                        "id": str(item["id"]),
                        "label": str(item["label"]),
                        "serverIds": [str(s) for s in item.get("serverIds", [])],
                    }
                    for item in loaded
                    if isinstance(item, dict) and item.get("id") and item.get("label")
                ]
        except json.JSONDecodeError:
            self._profiles = []

    async def _save_profiles(self) -> None:
        if self.db is None:
            return
        await self.db.execute(
            """
            INSERT INTO kv_state (key, value_json) VALUES (?, ?)
            ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
            """,
            (MCP_PROFILES_KV_KEY, json.dumps(self._profiles, ensure_ascii=False)),
        )

    def _resolve_client_config_path(self) -> Optional[Path]:
        # 1. Explicit path from Settings / Ajustes
        if self.settings.mcp_client_config_path is not None:
            return self.settings.mcp_client_config_path

        # 2. Path declared inside user's mcp_switch*.py
        inspected = inspect_switch_script(self.settings.mcp_switch_script)
        if isinstance(inspected.get("disabledStorePath"), Path):
            self._disabled_store_path = inspected["disabledStorePath"]
        if isinstance(inspected.get("clientConfigPath"), Path):
            return inspected["clientConfigPath"]

        # 3. Standard existing Windows AI host config files
        appdata = os.environ.get("APPDATA")
        candidates: list[Path] = []
        if appdata:
            candidates.append(Path(appdata) / "Claude" / "claude_desktop_config.json")
        candidates.extend(
            [
                Path.home() / ".gemini" / "antigravity" / "mcp_config.json",
                Path.home() / ".cursor" / "mcp.json",
                self.settings.mcp_config_path,
            ]
        )
        for path in candidates:
            if path.exists() and path.is_file():
                return path
        return self.settings.mcp_config_path

    def _read_json_dict(self, path: Optional[Path]) -> dict[str, Any]:
        if path is None or not path.exists() or not path.is_file():
            return {}
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
            return raw if isinstance(raw, dict) else {}
        except (OSError, json.JSONDecodeError):
            return {}

    def rescan(self) -> list[dict[str, Any]]:
        """Re-discovers real MCP servers from C:\\Dev\\Tools\\MCPs, host configs, and nodedeck.local.json."""
        self._resolved_client_config = self._resolve_client_config_path()

        # 1. Real servers installed under C:\Dev\Tools\MCPs (or mcps/msps)
        dir_servers = _discover_installed_from_directory(self.settings.mcp_directory)

        # 1b. Merge custom/override MCP servers declared in conflict-free nodedeck.local.json
        extra_local = getattr(self.settings, "extra_mcp_servers", None)
        if isinstance(extra_local, dict):
            for name, cfg in extra_local.items():
                if isinstance(cfg, dict):
                    merged_local = {**dir_servers.get(str(name), {}), **cfg}
                    merged_local.setdefault("_sourcePath", "nodedeck.local.json")
                    dir_servers[str(name)] = merged_local

        # 2. Active servers inside primary host config JSON + any additional read-only client configs
        active_map: dict[str, dict[str, Any]] = {}
        config_paths_to_read: list[Path] = []
        if self._resolved_client_config is not None:
            config_paths_to_read.append(self._resolved_client_config)
        for raw_extra_cfg in getattr(self.settings, "mcp_client_config_paths", []) or []:
            extra_path = _expand_path_str(str(raw_extra_cfg))
            if extra_path is not None and extra_path not in config_paths_to_read:
                config_paths_to_read.append(extra_path)

        for cfg_path in config_paths_to_read:
            client_doc = self._read_json_dict(cfg_path)
            raw_mcp_servers = client_doc.get("mcpServers")
            if isinstance(raw_mcp_servers, dict):
                for name, cfg in raw_mcp_servers.items():
                    if isinstance(cfg, dict) and str(name) not in active_map:
                        active_map[str(name)] = {**cfg, "_sourcePath": str(cfg_path)}

        # 3. Previously disabled servers saved by NodeDeck / switcher
        disabled_doc = self._read_json_dict(self._disabled_store_path)
        disabled_map: dict[str, dict[str, Any]] = {}
        raw_disabled = disabled_doc.get("mcpServers") if "mcpServers" in disabled_doc else disabled_doc
        if isinstance(raw_disabled, dict):
            for name, cfg in raw_disabled.items():
                if isinstance(cfg, dict):
                    disabled_map[str(name)] = dict(cfg)

        merged_names = sorted(
            set(dir_servers.keys()) | set(active_map.keys()) | set(disabled_map.keys()),
            key=lambda s: s.lower(),
        )

        self._servers = []
        self._server_configs = {}

        for name in merged_names:
            srv_id = _slugify(name)
            in_active = name in active_map
            base_cfg = active_map.get(name) or disabled_map.get(name) or dir_servers.get(name) or {}

            # Respect explicit `disabled: true` flag used by Antigravity/Cursor configs
            enabled = in_active and not bool(base_cfg.get("disabled", False))

            clean_cfg = {k: v for k, v in base_cfg.items() if not k.startswith("_")}
            self._server_configs[srv_id] = {
                "rawName": name,
                "config": clean_cfg,
                "sourcePath": str(base_cfg.get("_sourcePath") or self._resolved_client_config or ""),
            }

            tokens, tools_count = _estimate_tokens_and_tools(name, base_cfg)
            profile_ids = [
                p["id"] for p in self._profiles if srv_id in p.get("serverIds", [])
            ]
            self._servers.append(
                {
                    "id": srv_id,
                    "name": name,
                    "transport": _guess_transport(base_cfg),
                    "enabled": enabled,
                    "estimatedContextTokens": tokens,
                    "toolsCount": tools_count,
                    "profiles": profile_ids,
                    "sourcePath": self._server_configs[srv_id]["sourcePath"],
                }
            )

        if self._resolved_client_config and self._resolved_client_config.exists():
            self._discovery_source = str(self._resolved_client_config)
        elif self.settings.mcp_directory and self.settings.mcp_directory.exists():
            self._discovery_source = str(self.settings.mcp_directory)
        elif extra_local:
            self._discovery_source = "nodedeck.local.json"
        else:
            self._discovery_source = "sin-configurar"

        return self.list_servers()

    def _persist_host_config(self) -> None:
        """Atomically writes enabled servers to the real host config JSON and preserves disabled configs."""
        target_path = self._resolved_client_config or self.settings.mcp_config_path
        client_doc = self._read_json_dict(target_path)
        active_servers: dict[str, Any] = {}
        disabled_servers: dict[str, Any] = {}

        for srv in self._servers:
            meta = self._server_configs.get(srv["id"])
            if not meta:
                continue
            raw_name = str(meta["rawName"])
            cfg_copy = dict(meta["config"])
            cfg_copy.pop("disabled", None)

            if srv["enabled"]:
                active_servers[raw_name] = cfg_copy
            else:
                disabled_servers[raw_name] = cfg_copy

        client_doc["mcpServers"] = active_servers
        try:
            _atomic_write_json(target_path, client_doc)
        except OSError as exc:
            logger.warning("No se pudo escribir configuración MCP en %s: %s", target_path, exc)

        try:
            _atomic_write_json(
                self._disabled_store_path,
                {"mcpServers": disabled_servers},
            )
        except OSError as exc:
            logger.warning("No se pudo actualizar mcp_disabled_store.json: %s", exc)

    def list_servers(self) -> list[dict[str, Any]]:
        profile_map: dict[str, list[str]] = {}
        for prof in self._profiles:
            for sid in prof.get("serverIds", []):
                profile_map.setdefault(sid, []).append(prof["id"])

        return [
            {**srv, "profiles": list(profile_map.get(srv["id"], []))}
            for srv in self._servers
        ]

    def list_profiles(self) -> list[dict[str, Any]]:
        return [dict(p, serverIds=list(p.get("serverIds", []))) for p in self._profiles]

    def total_estimated_tokens(self) -> int:
        return sum(
            int(srv["estimatedContextTokens"])
            for srv in self._servers
            if srv["enabled"]
        )

    def get_status(self) -> dict[str, Any]:
        active_agents = int(self._active_agents_provider())
        return {
            "servers": self.list_servers(),
            "profiles": self.list_profiles(),
            "totalEstimatedContextTokens": self.total_estimated_tokens(),
            "activeAgentsCount": active_agents,
            "restartLocked": active_agents > 0,
            "sourcePath": self._discovery_source,
        }

    async def toggle_server(self, server_id: str) -> list[dict[str, Any]]:
        matched = False
        for srv in self._servers:
            if srv["id"] == server_id:
                srv["enabled"] = not srv["enabled"]
                matched = True
                break
        if not matched:
            raise KeyError(f"Servidor MCP no encontrado: {server_id}")

        self._persist_host_config()
        servers = self.list_servers()
        await self.event_bus.publish(
            "mcp_updated",
            {"mcpServers": servers, "mcpProfiles": self.list_profiles()},
        )
        return servers

    async def apply_profile(self, profile_id: str) -> list[dict[str, Any]]:
        profile = next((p for p in self._profiles if p["id"] == profile_id), None)
        if profile is None:
            raise KeyError(f"Perfil MCP no encontrado: {profile_id}")

        enabled_set = set(profile["serverIds"])
        for srv in self._servers:
            srv["enabled"] = srv["id"] in enabled_set

        self._persist_host_config()
        servers = self.list_servers()
        await self.event_bus.publish(
            "mcp_updated",
            {"mcpServers": servers, "mcpProfiles": self.list_profiles()},
        )
        return servers

    async def create_profile(
        self,
        *,
        label: str,
        server_ids: list[str],
    ) -> dict[str, Any]:
        clean_label = label.strip()
        if len(clean_label) < 2:
            raise ValueError("El nombre del perfil debe tener al menos 2 caracteres.")

        profile_id = f"{_slugify(clean_label)}-{uuid.uuid4().hex[:4]}"
        valid_ids = {s["id"] for s in self._servers}
        clean_ids = [sid for sid in server_ids if not valid_ids or sid in valid_ids]

        profile = {
            "id": profile_id,
            "label": clean_label,
            "serverIds": list(dict.fromkeys(clean_ids)),
        }
        self._profiles.append(profile)
        await self._save_profiles()
        await self.event_bus.publish(
            "mcp_updated",
            {"mcpServers": self.list_servers(), "mcpProfiles": self.list_profiles()},
        )
        return profile

    async def update_profile(
        self,
        profile_id: str,
        *,
        label: Optional[str] = None,
        server_ids: Optional[list[str]] = None,
    ) -> dict[str, Any]:
        target = next((p for p in self._profiles if p["id"] == profile_id), None)
        if target is None:
            raise KeyError(f"Perfil MCP no encontrado: {profile_id}")

        if label is not None:
            clean = label.strip()
            if len(clean) < 2:
                raise ValueError("El nombre del perfil debe tener al menos 2 caracteres.")
            target["label"] = clean

        if server_ids is not None:
            target["serverIds"] = list(dict.fromkeys(str(s) for s in server_ids))

        await self._save_profiles()
        await self.event_bus.publish(
            "mcp_updated",
            {"mcpServers": self.list_servers(), "mcpProfiles": self.list_profiles()},
        )
        return dict(target)

    async def delete_profile(self, profile_id: str) -> list[dict[str, Any]]:
        before = len(self._profiles)
        self._profiles = [p for p in self._profiles if p["id"] != profile_id]
        if len(self._profiles) == before:
            raise KeyError(f"Perfil MCP no encontrado: {profile_id}")

        await self._save_profiles()
        profiles = self.list_profiles()
        await self.event_bus.publish(
            "mcp_updated",
            {"mcpServers": self.list_servers(), "mcpProfiles": profiles},
        )
        return profiles

    async def safe_restart_client(self) -> dict[str, Any]:
        active_agents = int(self._active_agents_provider())
        if active_agents > 0:
            label = "agente activo" if active_agents == 1 else "agentes activos"
            return {
                "ok": False,
                "message": f"Bloqueado: {active_agents} {label}.",
            }

        enabled_count = sum(1 for s in self._servers if s["enabled"])
        self._persist_host_config()
        return {
            "ok": True,
            "message": f"Configuración aplicada ({enabled_count} MCP activos).",
        }
