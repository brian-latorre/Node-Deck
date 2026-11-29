from __future__ import annotations

import json
from collections import Counter
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from app.config import Settings

DAY_LABELS_ES = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"]


class TelemetryTracker:
    """Anti-ban safe incremental local file tailer for transcript.jsonl."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._byte_offset: int = 0
        self._last_path: Path | None = None
        self._daily_tokens: dict[str, int] = {}
        self._daily_sessions: dict[str, set[str]] = {}
        self._hourly_tokens: dict[int, int] = {h: 0 for h in range(24)}
        self._hourly_tools: dict[int, set[str]] = {h: set() for h in range(24)}
        self._model_counts: Counter[str] = Counter()
        self._today_tools: set[str] = set()

    def _reset(self) -> None:
        self._byte_offset = 0
        self._daily_tokens.clear()
        self._daily_sessions.clear()
        self._hourly_tokens = {h: 0 for h in range(24)}
        self._hourly_tools = {h: set() for h in range(24)}
        self._model_counts.clear()
        self._today_tools.clear()

    def poll(self) -> dict[str, Any]:
        """Reads only newly appended lines from transcript.jsonl using tracked byte offset."""
        transcript_path = self.settings.transcript_path
        today = datetime.now().date()
        today_iso = today.isoformat()

        if transcript_path is not None and transcript_path.exists() and transcript_path.is_file():
            try:
                file_size = transcript_path.stat().st_size
                if self._last_path != transcript_path or file_size < self._byte_offset:
                    self._reset()
                    self._last_path = transcript_path

                if file_size > self._byte_offset:
                    with transcript_path.open("rb") as handle:
                        handle.seek(self._byte_offset)
                        chunk = handle.read()
                        self._byte_offset = handle.tell()

                    for raw_line in chunk.decode("utf-8", errors="ignore").splitlines():
                        line = raw_line.strip()
                        if not line:
                            continue
                        self._ingest_line(line, today_iso)
            except OSError:
                pass

        return self.build_summary(today_iso)

    def _ingest_line(self, line: str, today_iso: str) -> None:
        try:
            record = json.loads(line)
        except json.JSONDecodeError:
            return
        if not isinstance(record, dict):
            return

        # Extract token counts safely from common local log formats.
        usage = record.get("usage") if isinstance(record.get("usage"), dict) else {}
        tokens = int(
            record.get("tokens")
            or (
                int(usage.get("input_tokens", 0))
                + int(usage.get("output_tokens", 0))
            )
            or 0
        )

        ts_raw = record.get("timestamp")
        event_dt = datetime.now()
        if isinstance(ts_raw, str):
            try:
                event_dt = datetime.fromisoformat(ts_raw.replace("Z", "+00:00"))
            except ValueError:
                pass

        day_iso = event_dt.date().isoformat()
        self._daily_tokens[day_iso] = self._daily_tokens.get(day_iso, 0) + max(0, tokens)

        session_id = str(record.get("session_id") or record.get("sessionId") or "local")
        self._daily_sessions.setdefault(day_iso, set()).add(session_id)

        model = record.get("model")
        if isinstance(model, str) and model.strip():
            self._model_counts[model.strip()] += 1

        tool = record.get("tool") or record.get("tool_name")
        if day_iso == today_iso:
            hour = event_dt.hour
            self._hourly_tokens[hour] = self._hourly_tokens.get(hour, 0) + max(0, tokens)
            if isinstance(tool, str) and tool.strip():
                clean_tool = tool.strip()
                self._hourly_tools[hour].add(clean_tool)
                self._today_tools.add(clean_tool)

    def build_summary(self, today_iso: str | None = None) -> dict[str, Any]:
        today = datetime.now().date()
        today_key = today_iso or today.isoformat()

        weekly_trend: list[dict[str, Any]] = []
        for delta in range(6, -1, -1):
            day = today - timedelta(days=delta)
            iso = day.isoformat()
            label = "Hoy" if delta == 0 else DAY_LABELS_ES[day.weekday()]
            weekly_trend.append(
                {
                    "dayLabel": label,
                    "dateIso": iso,
                    "tokens": self._daily_tokens.get(iso, 0),
                    "sessions": len(self._daily_sessions.get(iso, set())),
                }
            )

        intraday_velocity = [
            {
                "hour": h,
                "label": f"{h:02d}h",
                "tokens": self._hourly_tokens.get(h, 0),
                "activeTools": len(self._hourly_tools.get(h, set())),
            }
            for h in range(24)
        ]

        top_model = (
            self._model_counts.most_common(1)[0][0]
            if self._model_counts
            else "sin-datos"
        )
        source_display = (
            str(self.settings.transcript_path)
            if self.settings.transcript_path is not None
            else "transcript.jsonl (no configurado)"
        )

        return {
            "sourceFile": source_display,
            "todayTokens": self._daily_tokens.get(today_key, 0),
            "dailySoftTarget": self.settings.daily_soft_token_target,
            "activeSessionsToday": len(self._daily_sessions.get(today_key, set())),
            "topModel": top_model,
            "activeToolsCount": len(self._today_tools),
            "weeklyTrend": weekly_trend,
            "intradayVelocity": intraday_velocity,
        }
