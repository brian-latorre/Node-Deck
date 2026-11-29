# NodeDeck Phase 2 Backend Contract (FastAPI + WebSocket)

Base HTTP URL: `http://127.0.0.1:8765`  
Base WebSocket URL: `ws://127.0.0.1:8765/ws`

All response shapes mirror the strict TypeScript interfaces in `src/types/nodedeck.ts`.

---

## 1. Health & Snapshot

### `GET /api/health`
Used by `probeLocalBackendHealth()` to switch from `MockDataAdapter` to `LocalBackendAdapter`.
```json
{
  "status": "ok",
  "version": "0.2.0",
  "mode": "local"
}
```

### `GET /api/approvals` & `POST /api/approvals/{approval_id}/resolve`
Lists or resolves Level 2 agent approval requests (`{ "approved": true | false }`).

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
Response: `ActionResult` (`{ "ok": true, "message": "..." }`).

---

## 6. Ideas (Zero-Token Capture & Batch Triage)

### `POST /api/ideas`
Request body: `{ "text": "#mc ...", "source": "text" | "voice" }`  
Appends entry with YAML frontmatter to the routed Markdown file (`minecraft.md`, `web.md`, `nodedeck.md`, `career.md`, or `inbox.md`).  
Response: Created `IdeaNote`.

### `DELETE /api/ideas/{idea_id}`
Response: Remaining `IdeaNote[]`.

### `POST /api/ideas/batch-triage`
Sends all `inbox.md` items in one batch classification pass and moves them into their target files.  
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
Supported `type` values: `snapshot`, `service_updated`, `agent_tick`, `telemetry_updated`, `idea_added`.
