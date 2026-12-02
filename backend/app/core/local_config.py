from __future__ import annotations

import json
import os
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

LOCAL_CONFIG_FILENAME = "nodedeck.local.json"
LOCAL_CONFIG_EXAMPLE_FILENAME = "nodedeck.local.example.json"

ALLOWED_SCALAR_KEYS = {
    "mcpDirectory",
    "mcpSwitchScript",
    "mcpClientConfigPath",
    "scriptsDir",
    "transcriptPath",
    "obsidianDailyDir",
    "theme",
    "jellyfinUrl",
    "jellyfinApiKey",
}

ALLOWED_BOOL_KEYS = {
    "hideCareerBar",
    "jellyfinEnabled",
}

ALLOWED_INT_KEYS = {
    "lowDiskThresholdGb": (1, 500),
    "devInactiveDays": (1, 365),
    "scanDepth": (1, 3),
}


def get_repo_root() -> Path:
    return Path(__file__).resolve().parents[3]


def resolve_local_config_path(repo_root: Optional[Path] = None) -> Path:
    """
    Resolves the conflict-free local override file path:
      1. NODEDECK_LOCAL_CONFIG env var (if explicitly configured)
      2. <repo_root>/nodedeck.local.json (Git-ignored inside the repo)
      3. ~/.nodedeck/local.json (user-profile fallback if present)
    Defaults to <repo_root>/nodedeck.local.json when creating a new file.
    """
    env_override = os.environ.get("NODEDECK_LOCAL_CONFIG", "").strip()
    if env_override:
        return Path(os.path.expandvars(os.path.expanduser(env_override)))

    root = (repo_root or get_repo_root()).resolve()
    repo_local = root / LOCAL_CONFIG_FILENAME
    if repo_local.exists():
        return repo_local

    home_local = Path.home() / ".nodedeck" / "local.json"
    if home_local.exists():
        return home_local

    return repo_local


def _clean_text(value: Any, max_len: int = 1024) -> Optional[str]:
    if value is None:
        return None
    text = str(value).strip()
    if "\x00" in text:
        return None
    return text[:max_len]


def _clean_string_list(value: Any, max_items: int = 64) -> list[str]:
    if not isinstance(value, list):
        return []
    out: list[str] = []
    seen: set[str] = set()
    for item in value:
        cleaned = _clean_text(item)
        if not cleaned:
            continue
        key = cleaned.lower()
        if key not in seen:
            seen.add(key)
            out.append(cleaned)
        if len(out) >= max_items:
            break
    return out


def sanitize_local_overrides(raw: Any) -> dict[str, Any]:
    """Validates and sanitizes nodedeck.local.json contents safely."""
    if not isinstance(raw, dict):
        return {}

    cleaned: dict[str, Any] = {}

    for key in ALLOWED_SCALAR_KEYS:
        if key in raw and raw[key] is not None:
            val = _clean_text(raw[key])
            if val is not None:
                cleaned[key] = val

    for key in ALLOWED_BOOL_KEYS:
        if key in raw and raw[key] is not None:
            cleaned[key] = bool(raw[key])

    for key, (low, high) in ALLOWED_INT_KEYS.items():
        if key in raw and raw[key] is not None:
            try:
                cleaned[key] = max(low, min(high, int(raw[key])))
            except (TypeError, ValueError):
                pass

    if "scanRoots" in raw and isinstance(raw["scanRoots"], list):
        roots = _clean_string_list(raw["scanRoots"], max_items=32)
        if roots:
            cleaned["scanRoots"] = roots

    if "mcpClientConfigPaths" in raw and isinstance(raw["mcpClientConfigPaths"], list):
        cleaned["mcpClientConfigPaths"] = _clean_string_list(
            raw["mcpClientConfigPaths"], max_items=16
        )

    if "agentProcessPatterns" in raw and isinstance(raw["agentProcessPatterns"], list):
        cleaned["agentProcessPatterns"] = _clean_string_list(
            raw["agentProcessPatterns"], max_items=32
        )

    if "extraServices" in raw and isinstance(raw["extraServices"], list):
        services_out: list[dict[str, Any]] = []
        for entry in raw["extraServices"][:64]:
            if not isinstance(entry, dict):
                continue
            name = _clean_text(entry.get("name"), max_len=120)
            command = _clean_text(entry.get("command"), max_len=512)
            cwd = _clean_text(entry.get("cwd"), max_len=512)
            if not name or not command or not cwd:
                continue
            policy = str(entry.get("policy") or "on-demand").strip()
            if policy not in ("ephemeral", "on-demand", "persistent"):
                policy = "on-demand"
            try:
                idle_ttl = max(30, min(86400, int(entry.get("idleTtlSeconds", 300))))
            except (TypeError, ValueError):
                idle_ttl = 300
            svc_item: dict[str, Any] = {
                "name": name,
                "command": command,
                "cwd": cwd,
                "autoStart": bool(entry.get("autoStart", False)),
                "policy": policy,
                "idleTtlSeconds": idle_ttl,
            }
            if entry.get("id"):
                svc_id = _clean_text(entry.get("id"), max_len=80)
                if svc_id:
                    svc_item["id"] = svc_id
            services_out.append(svc_item)
        cleaned["extraServices"] = services_out

    if "extraMcpServers" in raw and isinstance(raw["extraMcpServers"], dict):
        mcps_out: dict[str, dict[str, Any]] = {}
        for name, cfg in list(raw["extraMcpServers"].items())[:64]:
            clean_name = _clean_text(name, max_len=120)
            if not clean_name or not isinstance(cfg, dict):
                continue
            entry_clean: dict[str, Any] = {}
            for k, v in cfg.items():
                if not isinstance(k, str) or k.startswith("_"):
                    continue
                if isinstance(v, (str, int, float, bool)):
                    entry_clean[k] = v
                elif isinstance(v, list):
                    entry_clean[k] = [str(item) for item in v if "\x00" not in str(item)]
                elif isinstance(v, dict):
                    entry_clean[k] = {
                        str(ek): str(ev)
                        for ek, ev in v.items()
                        if "\x00" not in str(ek) and "\x00" not in str(ev)
                    }
            if entry_clean:
                mcps_out[clean_name] = entry_clean
        cleaned["extraMcpServers"] = mcps_out

    return cleaned


def load_local_overrides(
    path: Optional[Path] = None,
    *,
    repo_root: Optional[Path] = None,
) -> tuple[dict[str, Any], Path, float]:
    """Loads nodedeck.local.json safely; returns (sanitized_dict, path, mtime)."""
    target = path or resolve_local_config_path(repo_root)
    if not target.exists() or not target.is_file():
        return {}, target, 0.0
    try:
        stat = target.stat()
        raw = json.loads(target.read_text(encoding="utf-8-sig"))
        return sanitize_local_overrides(raw), target, float(stat.st_mtime)
    except (OSError, json.JSONDecodeError):
        return {}, target, 0.0


def save_local_overrides(
    data: dict[str, Any],
    path: Optional[Path] = None,
    *,
    repo_root: Optional[Path] = None,
) -> Path:
    """Atomically writes sanitized overrides to nodedeck.local.json."""
    target = path or resolve_local_config_path(repo_root)
    target.parent.mkdir(parents=True, exist_ok=True)
    sanitized = sanitize_local_overrides(data)
    payload = {
        "_comment": "Configuracion local de NodeDeck (ignorada por Git). Tu agente local puede editar este archivo sin causar conflictos en git pull.",
        **sanitized,
    }
    tmp_path = target.with_suffix(target.suffix + ".tmp")
    tmp_path.write_text(
        json.dumps(payload, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    os.replace(tmp_path, target)
    return target


def ensure_local_config_file(
    *,
    repo_root: Optional[Path] = None,
    defaults: Optional[dict[str, Any]] = None,
) -> Path:
    """Creates nodedeck.local.json if missing without ever overwriting an existing file."""
    root = (repo_root or get_repo_root()).resolve()
    target = resolve_local_config_path(root)
    if target.exists():
        return target

    example = root / LOCAL_CONFIG_EXAMPLE_FILENAME
    if example.exists() and example.is_file() and defaults is None:
        try:
            raw = json.loads(example.read_text(encoding="utf-8-sig"))
            return save_local_overrides(raw, target)
        except (OSError, json.JSONDecodeError):
            pass

    return save_local_overrides(defaults or {}, target)


def get_local_config_status(
    *,
    repo_root: Optional[Path] = None,
    path: Optional[Path] = None,
) -> dict[str, Any]:
    root = (repo_root or get_repo_root()).resolve()
    overrides, target, mtime = load_local_overrides(path, repo_root=root)
    exists = target.exists() and target.is_file()
    modified_at = (
        datetime.fromtimestamp(mtime).isoformat(timespec="seconds")
        if exists and mtime > 0
        else None
    )
    return {
        "exists": exists,
        "path": str(target),
        "examplePath": str(root / LOCAL_CONFIG_EXAMPLE_FILENAME),
        "modifiedAt": modified_at,
        "mtime": mtime,
        "overrides": overrides,
        "summary": {
            "scanRootsCount": len(overrides.get("scanRoots", [])),
            "extraServicesCount": len(overrides.get("extraServices", [])),
            "extraMcpServersCount": len(overrides.get("extraMcpServers", {})),
            "agentPatternsCount": len(overrides.get("agentProcessPatterns", [])),
            "mcpClientConfigPathsCount": len(overrides.get("mcpClientConfigPaths", [])),
        },
    }
