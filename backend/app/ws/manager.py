from __future__ import annotations

from collections import defaultdict
from fastapi import WebSocket


class TelemetryHub:
    """In-memory WebSocket connection registry for real-time tracking and role alert rooms."""

    def __init__(self) -> None:
        self.rooms: dict[str, set[WebSocket]] = defaultdict(set)

    async def connect(self, room: str, ws: WebSocket) -> None:
        await ws.accept()
        self.rooms[room].add(ws)

    def disconnect(self, room: str, ws: WebSocket) -> None:
        conns = self.rooms.get(room)
        if not conns:
            return
        conns.discard(ws)
        if not conns:
            self.rooms.pop(room, None)

    async def broadcast(self, room: str, payload: dict) -> None:
        conns = list(self.rooms.get(room, set()))
        stale: list[WebSocket] = []
        for ws in conns:
            try:
                await ws.send_json(payload)
            except Exception:
                stale.append(ws)
        for ws in stale:
            self.disconnect(room, ws)


hub = TelemetryHub()
