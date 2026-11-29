from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from typing import Any, Callable, Coroutine, Set


Subscriber = Callable[[dict[str, Any]], Coroutine[Any, Any, None]]


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


class EventBus:
    """In-process pub/sub bus broadcasting state deltas to WebSocket subscribers."""

    def __init__(self) -> None:
        self._subscribers: Set[Subscriber] = set()
        self._lock = asyncio.Lock()

    async def subscribe(self, callback: Subscriber) -> None:
        async with self._lock:
            self._subscribers.add(callback)

    async def unsubscribe(self, callback: Subscriber) -> None:
        async with self._lock:
            self._subscribers.discard(callback)

    async def publish(self, event_type: str, payload: dict[str, Any]) -> None:
        envelope: dict[str, Any] = {
            "type": event_type,
            "timestamp": utc_now_iso(),
            "payload": payload,
        }
        async with self._lock:
            subscribers = list(self._subscribers)

        if not subscribers:
            return

        results = await asyncio.gather(
            *(sub(envelope) for sub in subscribers),
            return_exceptions=True,
        )
        # Drop dead subscribers silently so one closed socket never blocks others.
        stale = [
            sub
            for sub, res in zip(subscribers, results)
            if isinstance(res, Exception)
        ]
        if stale:
            async with self._lock:
                for sub in stale:
                    self._subscribers.discard(sub)
