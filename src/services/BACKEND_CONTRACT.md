# NodeDeck Backend Contract (FastAPI + WebSocket + FastMCP)

Base HTTP URL: `http://127.0.0.1:8765`  
Base WebSocket URL: `ws://127.0.0.1:8765/ws`  
MCP SSE / Streamable Endpoint: `http://127.0.0.1:8765/mcp`

All response shapes mirror the strict TypeScript interfaces in `src/types/nodedeck.ts`.

---

## 1. Health, Approvals, Undo & Snapshot

### `GET /api/health`
Used by `probeLocalBackendHealth()` to switch from `MockDataAdapter` to `LocalBackendAdapter`.
```json
{
  "status": "ok",
  "version": "0.3.0",
  "mode": "local"
}
```

### `GET /api/approvals`
Returns currently active Level 2 `PendingApproval[]` requests awaiting explicit user confirmation.

### `POST /api/approvals/{approval_id}/resolve`
Resolves a pending Level 2 agent approval request (`{ "approved": true | false }`).  
Response: `{ "approvalId": "...", "approved": true, "status": "approved" | "rejected" | "expired" }`.

### `POST /api/actions/undo`
Executes an allowlisted reversible undo action from a Level 1 `agent_action_toast` (`stop_service`, `start_service`, `delete_service`, `delete_idea`).  
Request body: `{ "action": "delete_idea", "params": { "idea_id": "idea-..." } }`  
Response: `ActionResult` (`{ "ok": true, "message": "..." }`).

### `GET /api/snapshot`
Returns a full `NodeDeckSnapshot` object containing:
- `telemetry: LocalTelemetry` (parsed locally from `transcript.jsonl`)
- `services: ServiceItem[]`
- `mcpServers: McpServer[]`
- `mcpProfiles: McpProfile[]`
- `projects: ProjectEntry[]` (scanned from `C:\Dev\Development` and `C:\Dev\Desarrollo con Inteligencia Artificial`)
- `agents: AgentOrchestrationState`
- `ideas: IdeaNote[]`
- `careerTracks: CareerTrack[]`
- `activeCareerTrackId: string`
- `idleGuard: IdleGuardState`
- `pendingApprovals: PendingApproval[]`

---

## 2. System & Shutdown Guard

### `POST /api/system/idle-guard/toggle`
Arms or disarms the Windows idle shutdown guard (`60s` grace timer).  
Response: `IdleGuardState` (`{ "armed": true, "timeoutSeconds": 60 }`).

---

## 3. Service Deck (Local Daemons & Scripts)

### `POST /api/services/{service_id}/{action}`
Path params: `action` in `start | stop | restart`.  
Response: Updated `ServiceItem` including latest `pid`, `status`, `cpuPercent`, `ramMb`, and `logs`.

### `GET /api/services/{service_id}/logs?lines=80`
Returns the latest ring-buffer log lines (`1..80`, default `30`) for the given service without reading unbounded files.  
Response: `{ "serviceId": "...", "status": "RUNNING", "lines": ["..."] }`.

### `POST /api/services`
Appends a user/agent script to `nodedeck.manifest.json` and optionally starts it.
Request body (`RegisterScriptPayload`):
```json
{
  "name": "Packwiz Auto Sync",
  "command": "python sync.py --watch",
  "cwd": "C:\\Dev\\Development\\packwiz-smp-121",
  "autoStart": true
}
```
Response: Created `ServiceItem`.

---

## 4. MCP Switcher & Safe Client Restart

### `POST /api/mcp/servers/{server_id}/toggle`
Toggles a single MCP server in the local client config file.  
Response: `McpServer[]`.

### `POST /api/mcp/profiles/{profile_id}/apply`
Applies preset (`web-dev | minecraft | study-research`).  
Response: `McpServer[]`.

### `POST /api/mcp/client/safe-restart`
Checks live `activeAgentsCount`. If `> 0`, refuses restart and returns `{ "ok": false, "message": "..." }`. Otherwise gracefully restarts the target MCP host process and returns `{ "ok": true, "message": "..." }`.

---

## 5. Projects Scanner

### `POST /api/projects/{project_id}/action`
Request body: `{ "action": "open-folder" | "terminal" | "ide" | "run-dev" }`  
Uses safe argument arrays and `cwd` confinement inside `SCAN_ROOTS` (handles Windows paths with spaces like `C:\Dev\Desarrollo con Inteligencia Artificial` without shell interpolation).  
Response: `ActionResult` (`{ "ok": true, "message": "..." }`).

---

## 6. Ideas (SQLite Multi-Tag Store & Optional Obsidian Mirror)

Ideas are persisted in local SQLite (`backend/data/nodedeck.db`, tables `ideas` + `idea_tags`) with dynamic multi-tag classification (zero static 5-file assumption). When `OBSIDIAN_DAILY_DIR` is configured in `backend/.env`, each captured idea is also mirrored append-only to `YYYY-MM-DD.md` and marked with `obsidianSynced: true`.

### `POST /api/ideas`
Request body: `{ "text": "#node-red #minecraft ...", "source": "text" | "voice" }`  
Extracts all `#tags` and matches discovered project slugs deterministically (`0 tokens`), storing rows in `ideas` + `idea_tags` and optionally appending to Obsidian daily notes.  
Response: Created `IdeaNote` (includes `tags: string[]`, `status: "inbox" | "categorized"`, and `obsidianSynced: boolean`).

### `DELETE /api/ideas/{idea_id}`
Deletes the note and its `idea_tags` rows in SQLite and emits `idea_deleted`.  
Response: Remaining `IdeaNote[]`.

### `POST /api/ideas/batch-triage`
Classifies all `status = "inbox"` rows in one batch pass and updates `idea_tags` + `target_file`.  
Response: `{ "updatedIdeas": IdeaNote[], "movedCount": number }`.

---

## 7. Career & Tech Radar

### `POST /api/career/select`
Body: `{ "trackId": "track-fastapi" }` -> `{ "activeTrackId": "track-fastapi" }`

### `POST /api/career/{track_id}/advance`
Increments completed milestones and updates streak. Response: `CareerTrack[]`.

### `POST /api/career/tracks`
Body: `{ "name": "Docker & CI", "firstMilestone": "Multi-stage builds", "totalSteps": 8 }`  
Response: `{ "tracks": CareerTrack[], "activeId": string }`.

---

## 8. WebSocket Stream (`ws://127.0.0.1:8765/ws`)

Server pushes JSON frames matching `WsEventEnvelope`:
```json
{
  "type": "agent_tick",
  "timestamp": "2026-11-29T13:22:10Z",
  "payload": {
    "agents": { "...": "AgentOrchestrationState" }
  }
}
```

Supported `type` values and payloads:
- `snapshot` -> full `NodeDeckSnapshot` (sent on initial connect and requested on reconnect via `GET /api/snapshot`)
- `service_updated` -> `{ "services": ServiceItem[] }`
- `agent_tick` -> `{ "agents": AgentOrchestrationState }`
- `telemetry_updated` -> `{ "telemetry": LocalTelemetry }`
- `idea_added` -> `{ "idea": IdeaNote, "ideas": IdeaNote[] }`
- `idea_deleted` -> `{ "ideaId": string, "ideas": IdeaNote[] }`
- `approval_requested` -> `{ "approval": PendingApproval }`
- `approval_resolved` -> `{ "approvalId": string, "approved": boolean, "status": "approved" | "rejected" | "expired" }`
- `mcp_updated` -> `{ "mcpServers": McpServer[] }`
- `career_updated` -> `{ "careerTracks": CareerTrack[], "activeCareerTrackId": string }`
- `idle_guard_updated` -> `{ "idleGuard": IdleGuardState }`
- `agent_action_toast` -> `{ "action": string, "summary": string, "actor": "agent" | "user", "undoable": boolean, "undoPayload"?: Record<string, unknown> }`

