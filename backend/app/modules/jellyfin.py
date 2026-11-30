from __future__ import annotations

import asyncio
import json
import logging
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Any, Callable, Optional

logger = logging.getLogger("nodedeck.jellyfin")

DEFAULT_JELLYFIN_TIMEOUT_SECONDS = 2.5

# Official Jellyfin ScheduledTask names / keys for transcode & cache maintenance
TRANSCODE_TASK_MARKERS = ("clean transcode", "transcode directory")
CACHE_TASK_MARKERS = ("clean cache", "cache directory")

# Block cloud metadata endpoints while allowing local / LAN Jellyfin servers
BLOCKED_METADATA_HOSTS = {
    "169.254.169.254",
    "metadata.google.internal",
    "metadata.goog",
}


def validate_jellyfin_url(raw_url: str) -> str:
    """Validates and normalizes a Jellyfin base URL (http/https only, no embedded credentials)."""
    cleaned = raw_url.strip().rstrip("/")
    if not cleaned:
        return ""
    parsed = urllib.parse.urlparse(cleaned)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("La URL de Jellyfin debe usar http:// o https://.")
    if not parsed.hostname:
        raise ValueError("La URL de Jellyfin no tiene un host válido.")
    if parsed.username or parsed.password:
        raise ValueError("No incluyas credenciales dentro de la URL de Jellyfin.")
    host_lower = parsed.hostname.lower()
    if host_lower in BLOCKED_METADATA_HOSTS:
        raise ValueError("Host bloqueado por política de seguridad.")
    return cleaned


def parse_jellyfin_sessions(sessions: Any) -> tuple[int, int]:
    """
    Parses Jellyfin GET /Sessions JSON into (active_streams, active_transcodes).
    Counts only sessions with active NowPlayingItem; transcodes check TranscodingInfo or PlayMethod.
    """
    if not isinstance(sessions, list):
        return 0, 0

    active_streams = 0
    active_transcodes = 0
    for session in sessions:
        if not isinstance(session, dict):
            continue
        if session.get("NowPlayingItem") is None:
            continue
        active_streams += 1

        transcoding_info = session.get("TranscodingInfo")
        play_state = session.get("PlayState")
        play_method = (
            str(play_state.get("PlayMethod", "")).lower()
            if isinstance(play_state, dict)
            else ""
        )
        if isinstance(transcoding_info, dict) or play_method == "transcode":
            active_transcodes += 1

    return active_streams, active_transcodes


def find_cleanup_task_ids(tasks: Any) -> list[dict[str, str]]:
    """Extracts official Jellyfin Clean Transcode & Clean Cache ScheduledTask IDs."""
    if not isinstance(tasks, list):
        return []

    matched: list[dict[str, str]] = []
    seen_ids: set[str] = set()
    for task in tasks:
        if not isinstance(task, dict):
            continue
        task_id = str(task.get("Id") or "").strip()
        name = str(task.get("Name") or "").strip()
        key = str(task.get("Key") or "").strip()
        if not task_id or task_id in seen_ids:
            continue
        haystack = f"{name} {key}".lower()
        if any(m in haystack for m in TRANSCODE_TASK_MARKERS) or any(
            m in haystack for m in CACHE_TASK_MARKERS
        ):
            seen_ids.add(task_id)
            matched.append({"id": task_id, "name": name or key})
    return matched


@dataclass(frozen=True)
class JellyfinHttpResponse:
    status: int
    body: Any


HttpTransport = Callable[
    [str, str, dict[str, str], float],
    JellyfinHttpResponse,
]


def _default_urllib_transport(
    method: str,
    url: str,
    headers: dict[str, str],
    timeout: float,
) -> JellyfinHttpResponse:
    req = urllib.request.Request(url=url, method=method.upper(), headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = int(getattr(resp, "status", 200))
            raw = resp.read().decode("utf-8", errors="ignore").strip()
            parsed: Any = json.loads(raw) if raw else None
            return JellyfinHttpResponse(status=status, body=parsed)
    except urllib.error.HTTPError as exc:
        raise RuntimeError(f"HTTP {exc.code} desde Jellyfin") from exc
    except urllib.error.URLError as exc:
        raise ConnectionError(f"Jellyfin inaccesible: {exc.reason}") from exc


class JellyfinClient:
    """Official Jellyfin REST API connector for system health, sessions, and safe cache tasks."""

    def __init__(
        self,
        *,
        base_url: str = "",
        api_key: str = "",
        enabled: bool = False,
        timeout: float = DEFAULT_JELLYFIN_TIMEOUT_SECONDS,
        transport: Optional[HttpTransport] = None,
    ) -> None:
        self._base_url = ""
        self._api_key = ""
        self._enabled = False
        self._timeout = timeout
        self._transport: HttpTransport = transport or _default_urllib_transport
        self.configure(base_url=base_url, api_key=api_key, enabled=enabled)

    def configure(self, *, base_url: str, api_key: str, enabled: bool) -> None:
        self._enabled = bool(enabled)
        self._api_key = str(api_key or "").strip()
        raw_url = str(base_url or "").strip()
        if raw_url:
            try:
                self._base_url = validate_jellyfin_url(raw_url)
            except ValueError:
                self._base_url = ""
        else:
            self._base_url = ""

    def _headers(self) -> dict[str, str]:
        headers = {
            "Accept": "application/json",
            "User-Agent": "NodeDeck-StorageGuard/1.0",
        }
        if self._api_key:
            headers["X-Emby-Token"] = self._api_key
            headers["Authorization"] = f'MediaBrowser Token="{self._api_key}"'
        return headers

    def _request_sync(self, method: str, path: str) -> JellyfinHttpResponse:
        if not self._base_url:
            raise ConnectionError("URL de Jellyfin no configurada.")
        url = f"{self._base_url}{path}"
        return self._transport(method, url, self._headers(), self._timeout)

    def get_status_sync(self) -> dict[str, Any]:
        """Queries GET /System/Info and GET /Sessions safely without exposing API keys."""
        if not self._enabled or not self._base_url:
            return {
                "enabled": self._enabled,
                "configured": bool(self._base_url and self._api_key),
                "online": False,
                "serverName": None,
                "version": None,
                "activeStreams": 0,
                "activeTranscodes": 0,
                "error": None if not self._enabled else "Sin URL",
            }

        try:
            info_resp = self._request_sync("GET", "/System/Info")
            info = info_resp.body if isinstance(info_resp.body, dict) else {}
            sessions_resp = self._request_sync("GET", "/Sessions")
            active_streams, active_transcodes = parse_jellyfin_sessions(
                sessions_resp.body
            )
            return {
                "enabled": True,
                "configured": bool(self._base_url and self._api_key),
                "online": True,
                "serverName": str(info.get("ServerName") or "Jellyfin"),
                "version": str(info.get("Version") or ""),
                "activeStreams": active_streams,
                "activeTranscodes": active_transcodes,
                "error": None,
            }
        except Exception as exc:
            logger.debug("Jellyfin status check failed: %s", exc)
            return {
                "enabled": True,
                "configured": bool(self._base_url and self._api_key),
                "online": False,
                "serverName": None,
                "version": None,
                "activeStreams": 0,
                "activeTranscodes": 0,
                "error": "Offline",
            }

    async def get_status(self) -> dict[str, Any]:
        return await asyncio.to_thread(self.get_status_sync)

    def trigger_cleanup_tasks_sync(self) -> dict[str, Any]:
        """
        Triggers Jellyfin's official 'Clean Transcode Directory' and 'Clean Cache Directory'
        tasks via POST /ScheduledTasks/Running/{id} ONLY when activeTranscodes == 0.
        """
        if not self._enabled or not self._base_url:
            return {
                "ok": False,
                "skipped": "disabled",
                "triggeredTasks": [],
                "activeTranscodes": 0,
                "message": "Jellyfin desactivado o sin configurar.",
            }

        status = self.get_status_sync()
        if not status["online"]:
            return {
                "ok": False,
                "skipped": "offline",
                "triggeredTasks": [],
                "activeTranscodes": 0,
                "message": "Jellyfin no está en línea.",
            }

        active_transcodes = int(status.get("activeTranscodes", 0))
        if active_transcodes > 0:
            return {
                "ok": False,
                "skipped": "active_transcodes",
                "triggeredTasks": [],
                "activeTranscodes": active_transcodes,
                "message": f"Omitido: {active_transcodes} transcodificación(es) activa(s).",
            }

        try:
            tasks_resp = self._request_sync("GET", "/ScheduledTasks")
            tasks_to_run = find_cleanup_task_ids(tasks_resp.body)
            triggered: list[str] = []
            for task in tasks_to_run:
                self._request_sync("POST", f"/ScheduledTasks/Running/{task['id']}")
                triggered.append(task["name"])
            return {
                "ok": True,
                "skipped": None,
                "triggeredTasks": triggered,
                "activeTranscodes": 0,
                "message": (
                    f"{len(triggered)} tareas de caché ejecutadas en Jellyfin."
                    if triggered
                    else "Sin tareas de limpieza encontradas en Jellyfin."
                ),
            }
        except Exception as exc:
            logger.debug("Jellyfin cleanup task trigger failed: %s", exc)
            return {
                "ok": False,
                "skipped": "error",
                "triggeredTasks": [],
                "activeTranscodes": 0,
                "message": "Error ejecutando tareas en Jellyfin.",
            }

    async def trigger_cleanup_tasks(self) -> dict[str, Any]:
        return await asyncio.to_thread(self.trigger_cleanup_tasks_sync)
