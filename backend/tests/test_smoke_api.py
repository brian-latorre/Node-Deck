from __future__ import annotations

from fastapi.testclient import TestClient


def test_health_and_snapshot_endpoints(test_app) -> None:
    with TestClient(test_app) as client:
        health_res = client.get("/api/health")
        assert health_res.status_code == 200
        assert health_res.json() == {
            "status": "ok",
            "version": "0.2.0",
            "mode": "local",
        }

        snap_res = client.get("/api/snapshot")
        assert snap_res.status_code == 200
        body = snap_res.json()
        for key in (
            "telemetry",
            "services",
            "mcpServers",
            "mcpProfiles",
            "projects",
            "agents",
            "ideas",
            "careerTracks",
            "activeCareerTrackId",
            "idleGuard",
            "pendingApprovals",
        ):
            assert key in body


def test_websocket_connects_and_sends_initial_snapshot(test_app) -> None:
    with TestClient(test_app) as client:
        with client.websocket_connect("/ws") as ws:
            initial = ws.receive_json()
            assert initial["type"] == "snapshot"
            assert "timestamp" in initial
            assert "telemetry" in initial["payload"]
            assert "services" in initial["payload"]

            ws.send_json({"type": "ping"})
            pong = ws.receive_json()
            assert pong["type"] == "pong"
