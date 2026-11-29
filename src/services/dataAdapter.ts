import type {
  ActionResult,
  AgentOrchestrationState,
  CareerTrack,
  ConnectionState,
  IdeaNote,
  IdleGuardState,
  INodeDeckAdapter,
  McpProfileId,
  McpServer,
  NodeDeckSnapshot,
  ProjectActionType,
  RegisterScriptPayload,
  ServiceItem,
  ServiceLogsResponse,
  WsEventEnvelope,
} from '../types/nodedeck';
import {
  classifyInboxForBatchTriage,
  normalizeTagSlug,
  routeIdeaLocally,
} from '../utils/ideaRouter';
import { slugifyScriptId } from '../utils/manifestBuilder';
import { createInitialMockSnapshot } from './mockSeed';

export const LOCAL_API_BASE = 'http://127.0.0.1:8765';
export const LOCAL_WS_URL = 'ws://127.0.0.1:8765/ws';

function nowTimeLabel(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function nowDateTimeLabel(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mo = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mo}-${dd} ${hh}:${mm}`;
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export class MockDataAdapter implements INodeDeckAdapter {
  public readonly mode = 'mock' as const;
  private state: NodeDeckSnapshot;

  constructor(initialState?: NodeDeckSnapshot) {
    this.state = initialState ? deepClone(initialState) : createInitialMockSnapshot();
  }

  async getInitialSnapshot(): Promise<NodeDeckSnapshot> {
    return deepClone(this.state);
  }

  async resolveApproval(
    _approvalId: string,
    approved: boolean
  ): Promise<ActionResult> {
    return {
      ok: true,
      message: approved
        ? 'Aprobación simulada en Mock Mode.'
        : 'Acción rechazada en Mock Mode.',
    };
  }

  async executeUndo(undoPayload: Record<string, unknown>): Promise<ActionResult> {
    const action = String(undoPayload.action ?? '');
    const params =
      typeof undoPayload.params === 'object' && undoPayload.params !== null
        ? (undoPayload.params as Record<string, unknown>)
        : undoPayload;
    const ideaId =
      typeof params.idea_id === 'string'
        ? params.idea_id
        : typeof params.ideaId === 'string'
          ? params.ideaId
          : null;
    const serviceId =
      typeof params.service_id === 'string'
        ? params.service_id
        : typeof params.serviceId === 'string'
          ? params.serviceId
          : null;

    if (action === 'delete_idea' && ideaId) {
      await this.deleteIdea(ideaId);
      return { ok: true, message: 'Idea revertida en Mock Mode.' };
    }
    if ((action === 'stop_service' || action === 'start_service') && serviceId) {
      await this.controlService(
        serviceId,
        action === 'stop_service' ? 'stop' : 'start'
      );
      return { ok: true, message: 'Cambio de servicio revertido.' };
    }
    if (action === 'delete_service' && serviceId) {
      this.state.services = this.state.services.filter(
        (svc) => svc.id !== serviceId
      );
      return { ok: true, message: 'Script registrado eliminado.' };
    }
    return { ok: false, message: 'Acción de deshacer no soportada.' };
  }

  async toggleIdleGuard(): Promise<IdleGuardState> {
    this.state.idleGuard = {
      ...this.state.idleGuard,
      armed: !this.state.idleGuard.armed,
    };
    return deepClone(this.state.idleGuard);
  }

  async controlService(
    serviceId: string,
    action: 'start' | 'stop' | 'restart'
  ): Promise<ServiceItem> {
    const target = this.state.services.find((svc) => svc.id === serviceId);
    if (!target) {
      throw new Error(`Servicio no encontrado: ${serviceId}`);
    }

    const stamp = nowTimeLabel();
    if (action === 'stop') {
      target.status = 'STOPPED';
      target.cpuPercent = 0;
      target.ramMb = 0;
      target.pid = null;
      target.uptimeSeconds = 0;
      target.logs = [...target.logs, `[${stamp}] Proceso detenido (SIGTERM)`];
    } else if (action === 'start') {
      target.status = 'RUNNING';
      target.cpuPercent = Number((0.6 + (target.name.length % 4) * 0.5).toFixed(1));
      target.ramMb = 42 + (target.name.length % 5) * 18;
      target.pid = 16000 + Math.floor(Math.random() * 2000);
      target.uptimeSeconds = 1;
      target.logs = [...target.logs, `[${stamp}] Proceso iniciado (PID ${target.pid})`];
    } else {
      target.status = 'RUNNING';
      target.cpuPercent = Number((0.9 + (target.name.length % 3) * 0.4).toFixed(1));
      target.ramMb = Math.max(38, target.ramMb || 64);
      target.pid = 17000 + Math.floor(Math.random() * 2000);
      target.uptimeSeconds = 1;
      target.logs = [
        ...target.logs,
        `[${stamp}] Reinicio limpio completado (PID ${target.pid})`,
      ];
    }

    return deepClone(target);
  }

  async getServiceLogs(
    serviceId: string,
    lines = 80
  ): Promise<ServiceLogsResponse> {
    const target = this.state.services.find((svc) => svc.id === serviceId);
    if (!target) {
      throw new Error(`Servicio no encontrado: ${serviceId}`);
    }
    return {
      serviceId: target.id,
      status: target.status,
      lines: target.logs.slice(-Math.max(1, lines)),
    };
  }

  async registerScript(payload: RegisterScriptPayload): Promise<ServiceItem> {
    const baseId = slugifyScriptId(payload.name);
    const uniqueId = this.state.services.some((s) => s.id === baseId)
      ? `${baseId}-${Date.now().toString().slice(-4)}`
      : baseId;

    const created: ServiceItem = {
      id: uniqueId,
      name: payload.name.trim(),
      command: payload.command.trim(),
      cwd: payload.cwd.trim(),
      autoStart: payload.autoStart,
      status: payload.autoStart ? 'RUNNING' : 'STOPPED',
      cpuPercent: payload.autoStart ? 0.5 : 0,
      ramMb: payload.autoStart ? 34 : 0,
      pid: payload.autoStart ? 18240 : null,
      uptimeSeconds: payload.autoStart ? 1 : 0,
      logs: [
        `[${nowTimeLabel()}] Registrado en nodedeck.manifest.json`,
        payload.autoStart
          ? `[${nowTimeLabel()}] Auto-inicio habilitado: proceso activo`
          : `[${nowTimeLabel()}] Listo para iniciar manualmente`,
      ],
    };

    this.state.services = [created, ...this.state.services];
    return deepClone(created);
  }

  async toggleMcpServer(serverId: string): Promise<McpServer[]> {
    this.state.mcpServers = this.state.mcpServers.map((srv) =>
      srv.id === serverId ? { ...srv, enabled: !srv.enabled } : srv
    );
    return deepClone(this.state.mcpServers);
  }

  async applyMcpProfile(profileId: McpProfileId): Promise<McpServer[]> {
    const profile = this.state.mcpProfiles.find((p) => p.id === profileId);
    if (!profile) {
      return deepClone(this.state.mcpServers);
    }
    const enabledSet = new Set(profile.serverIds);
    this.state.mcpServers = this.state.mcpServers.map((srv) => ({
      ...srv,
      enabled: enabledSet.has(srv.id),
    }));
    return deepClone(this.state.mcpServers);
  }

  async safeRestartClient(): Promise<ActionResult> {
    if (this.state.agents.activeAgentsCount > 0) {
      return {
        ok: false,
        message: `Bloqueado: ${this.state.agents.activeAgentsCount} agente activo. Detén la sesión para reiniciar.`,
      };
    }

    const enabledCount = this.state.mcpServers.filter((s) => s.enabled).length;
    return {
      ok: true,
      message: `Cliente reiniciado con ${enabledCount} servidores MCP activos.`,
    };
  }

  async setSimulatedActiveAgents(count: number): Promise<AgentOrchestrationState> {
    const safeCount = Math.max(0, Math.min(3, Math.floor(count)));
    this.state.agents = {
      ...this.state.agents,
      activeAgentsCount: safeCount,
      status: safeCount > 0 ? 'running' : 'idle',
      advisorFeed: [
        {
          id: `adv-${Date.now()}`,
          severity: safeCount > 0 ? 'warn' : 'ok',
          title:
            safeCount > 0
              ? 'Reinicio de cliente retenido'
              : 'Reinicio de cliente disponible',
          detail:
            safeCount > 0
              ? `Hay ${safeCount} agente activo. Espera a que termine antes de reiniciar.`
              : 'Sin sesiones activas. Puedes reiniciar el cliente MCP.',
          timestamp: nowTimeLabel(),
        },
        ...this.state.agents.advisorFeed.slice(0, 4),
      ],
    };
    return deepClone(this.state.agents);
  }

  async runProjectAction(
    projectId: string,
    action: ProjectActionType
  ): Promise<ActionResult> {
    const project = this.state.projects.find((p) => p.id === projectId);
    if (!project) {
      return { ok: false, message: 'Proyecto no encontrado.' };
    }

    const labels: Record<ProjectActionType, string> = {
      'open-folder': `Explorador abierto en ${project.fullPath}`,
      terminal: `Terminal iniciada en ${project.name} (${project.gitBranch})`,
      ide: `IDE abierto para ${project.name}`,
      'run-dev': `Servidor dev lanzado para ${project.name}`,
    };

    if (action === 'run-dev' && project.activePort === null) {
      project.activePort = 5173;
    }

    return { ok: true, message: labels[action] };
  }

  triggerAgentSimulation(
    onTick: (state: AgentOrchestrationState) => void
  ): () => void {
    const sessionNum = Math.floor(1000 + Math.random() * 8999);
    const steps: Array<{
      elapsed: number;
      files: number;
      active: number;
      status: 'running' | 'completed';
      routingSummary: string;
      progress: [number, number, number];
      statuses: ['running' | 'verifying' | 'completed', 'idle' | 'running' | 'verifying' | 'completed', 'idle' | 'running' | 'verifying' | 'completed'];
      tokens: [number, number, number];
      event?: { actor: string; action: string; filePath?: string };
      advisor?: { severity: 'ok' | 'warn' | 'info'; title: string; detail: string };
    }> = [
      {
        elapsed: 4,
        files: 2,
        active: 3,
        status: 'running',
        routingSummary: 'Bifurcando en 3 subagentes paralelos',
        progress: [25, 10, 5],
        statuses: ['running', 'running', 'idle'],
        tokens: [1_840, 920, 310],
        event: {
          actor: 'Orquestador',
          action: `Nueva sesión sess-${sessionNum} iniciada`,
        },
        advisor: {
          severity: 'info',
          title: 'Plan de delegación confirmado',
          detail: '3 ramas asignadas sin superposición de escritura.',
        },
      },
      {
        elapsed: 16,
        files: 4,
        active: 3,
        status: 'running',
        routingSummary: 'Mapa listo · pruebas y auditoría en curso',
        progress: [72, 44, 28],
        statuses: ['running', 'running', 'running'],
        tokens: [4_950, 5_120, 3_480],
        event: {
          actor: 'Repo Mapper',
          action: 'Detectados 6 endpoints REST y 5 eventos WebSocket',
          filePath: 'src/services/BACKEND_CONTRACT.md',
        },
      },
      {
        elapsed: 29,
        files: 6,
        active: 2,
        status: 'running',
        routingSummary: 'Repo Mapper completado · verificando cobertura',
        progress: [100, 80, 66],
        statuses: ['completed', 'running', 'verifying'],
        tokens: [6_610, 9_840, 6_790],
        event: {
          actor: 'Test Runner',
          action: '14/14 pruebas unitarias aprobadas',
          filePath: 'src/utils/nodedeck.test.ts',
        },
      },
      {
        elapsed: 41,
        files: 8,
        active: 1,
        status: 'running',
        routingSummary: 'Verificación final de tipos antes de cerrar',
        progress: [100, 100, 92],
        statuses: ['completed', 'completed', 'verifying'],
        tokens: [6_610, 12_140, 9_120],
        event: {
          actor: 'Code Auditor',
          action: 'Validando cero tipos any y almacenamiento seguro',
          filePath: 'src/services/dataAdapter.ts',
        },
      },
      {
        elapsed: 48,
        files: 8,
        active: 0,
        status: 'completed',
        routingSummary: 'Ejecución completada · reinicio MCP desbloqueado',
        progress: [100, 100, 100],
        statuses: ['completed', 'completed', 'completed'],
        tokens: [6_610, 12_140, 9_640],
        event: {
          actor: 'Orquestador',
          action: 'Verificación completada sin errores',
        },
        advisor: {
          severity: 'ok',
          title: 'Sesión verificada y cerrada',
          detail: '0 agentes activos. El cliente MCP ya puede reiniciarse.',
        },
      },
    ];

    let stepIndex = 0;
    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];

    const applyStep = (idx: number) => {
      if (cancelled) return;
      const step = steps[idx];
      const stamp = nowTimeLabel();

      const nextSubagents = this.state.agents.subagents.map((sub, i) => ({
        ...sub,
        status: step.statuses[i],
        progress: step.progress[i],
        tokens: step.tokens[i],
      }));

      const nextTimeline = step.event
        ? [
            {
              id: `ev-${Date.now()}-${idx}`,
              timestamp: stamp,
              actor: step.event.actor,
              action: step.event.action,
              filePath: step.event.filePath,
            },
            ...this.state.agents.timeline.slice(0, 7),
          ]
        : this.state.agents.timeline;

      const nextAdvisor = step.advisor
        ? [
            {
              id: `adv-${Date.now()}-${idx}`,
              severity: step.advisor.severity,
              title: step.advisor.title,
              detail: step.advisor.detail,
              timestamp: stamp,
            },
            ...this.state.agents.advisorFeed.slice(0, 4),
          ]
        : this.state.agents.advisorFeed;

      this.state.agents = {
        ...this.state.agents,
        sessionId: `sess-${sessionNum}`,
        status: step.status,
        elapsedSeconds: step.elapsed,
        filesTouched: step.files,
        activeAgentsCount: step.active,
        routing: {
          ...this.state.agents.routing,
          summary: step.routingSummary,
          activeForks: step.active,
          updatedAt: stamp,
        },
        subagents: nextSubagents,
        advisorFeed: nextAdvisor,
        timeline: nextTimeline,
      };

      onTick(deepClone(this.state.agents));
    };

    applyStep(0);
    for (stepIndex = 1; stepIndex < steps.length; stepIndex += 1) {
      const current = stepIndex;
      const timer = setTimeout(() => applyStep(current), current * 950);
      timers.push(timer);
    }

    return () => {
      cancelled = true;
      timers.forEach((t) => clearTimeout(t));
    };
  }

  async addIdea(text: string, source: 'text' | 'voice'): Promise<IdeaNote> {
    const projectSlugs = this.state.projects.map((p) => normalizeTagSlug(p.name));
    const routed = routeIdeaLocally(text, projectSlugs);
    const note: IdeaNote = {
      id: `idea-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      rawText: text.trim(),
      cleanText: routed.cleanText,
      targetFile: routed.targetFile,
      matchedRule: routed.matchedRule,
      tags: routed.tags,
      status: routed.targetFile === 'inbox.md' ? 'inbox' : 'categorized',
      createdAt: nowDateTimeLabel(),
      source,
      obsidianSynced: false,
    };
    this.state.ideas = [note, ...this.state.ideas];
    return deepClone(note);
  }

  async deleteIdea(ideaId: string): Promise<IdeaNote[]> {
    this.state.ideas = this.state.ideas.filter((n) => n.id !== ideaId);
    return deepClone(this.state.ideas);
  }

  async batchTriageInbox(): Promise<{ updatedIdeas: IdeaNote[]; movedCount: number }> {
    let movedCount = 0;
    this.state.ideas = this.state.ideas.map((note) => {
      if (note.targetFile !== 'inbox.md') {
        return note;
      }
      movedCount += 1;
      const classified = classifyInboxForBatchTriage(note.rawText);
      return {
        ...note,
        targetFile: classified.targetFile,
        matchedRule: classified.matchedRule,
        tags: classified.tags,
        triagedByBatch: true,
      };
    });
    return {
      updatedIdeas: deepClone(this.state.ideas),
      movedCount,
    };
  }

  async selectCareerTrack(trackId: string): Promise<string> {
    const exists = this.state.careerTracks.some((t) => t.id === trackId);
    if (exists) {
      this.state.activeCareerTrackId = trackId;
    }
    return this.state.activeCareerTrackId;
  }

  async advanceCareerStep(trackId: string): Promise<CareerTrack[]> {
    this.state.careerTracks = this.state.careerTracks.map((track) => {
      if (track.id !== trackId) return track;
      const nextCompleted = Math.min(track.totalSteps, track.completedSteps + 1);
      const nextMilestoneIndex = Math.min(
        track.milestones.length - 1,
        nextCompleted
      );
      return {
        ...track,
        completedSteps: nextCompleted,
        streakDays:
          nextCompleted > track.completedSteps
            ? track.streakDays + 1
            : track.streakDays,
        currentMilestone:
          nextCompleted >= track.totalSteps
            ? 'Ruta completada'
            : track.milestones[nextMilestoneIndex] ?? track.currentMilestone,
      };
    });
    return deepClone(this.state.careerTracks);
  }

  async addCareerTrack(
    name: string,
    firstMilestone: string,
    totalSteps: number
  ): Promise<{ tracks: CareerTrack[]; activeId: string }> {
    const cleanName = name.trim();
    const cleanMilestone = firstMilestone.trim() || 'Primer hito definido';
    const clampedSteps = Math.max(3, Math.min(20, Math.floor(totalSteps || 8)));
    const id = `track-${slugifyScriptId(cleanName)}-${Date.now().toString().slice(-3)}`;

    const created: CareerTrack = {
      id,
      name: cleanName,
      completedSteps: 0,
      totalSteps: clampedSteps,
      currentMilestone: cleanMilestone,
      milestones: [cleanMilestone],
      streakDays: 1,
    };

    this.state.careerTracks = [...this.state.careerTracks, created];
    this.state.activeCareerTrackId = id;
    return {
      tracks: deepClone(this.state.careerTracks),
      activeId: id,
    };
  }
}

export class LocalBackendAdapter implements INodeDeckAdapter {
  public readonly mode = 'local' as const;
  private readonly baseUrl: string;
  private readonly wsUrl: string;
  private readonly fallback: MockDataAdapter;

  constructor(
    baseUrl = LOCAL_API_BASE,
    wsUrl = LOCAL_WS_URL,
    fallback = new MockDataAdapter()
  ) {
    this.baseUrl = baseUrl;
    this.wsUrl = wsUrl;
    this.fallback = fallback;
  }

  private async requestJson<T>(path: string, init?: RequestInit): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          ...(init?.headers ?? {}),
        },
        signal: controller.signal,
      });
      if (!response.ok) {
        let detail = `Error del backend (HTTP ${response.status})`;
        try {
          const errBody = (await response.json()) as {
            detail?: string | Array<{ msg?: string }>;
            message?: string;
          };
          if (typeof errBody.detail === 'string' && errBody.detail.trim()) {
            detail = errBody.detail.trim();
          } else if (Array.isArray(errBody.detail) && errBody.detail[0]?.msg) {
            detail = errBody.detail[0].msg;
          } else if (typeof errBody.message === 'string' && errBody.message.trim()) {
            detail = errBody.message.trim();
          }
        } catch {
          // Keep HTTP status fallback message
        }
        throw new Error(detail);
      }
      return (await response.json()) as T;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new Error('Tiempo de espera agotado al conectar con 127.0.0.1:8765.');
      }
      throw err;
    } finally {
      clearTimeout(timeout);
    }
  }

  async getInitialSnapshot(): Promise<NodeDeckSnapshot> {
    return this.requestJson<NodeDeckSnapshot>('/api/snapshot');
  }

  subscribeEvents(
    onEvent: (envelope: WsEventEnvelope) => void,
    onConnectionChange?: (connected: boolean) => void
  ): () => void {
    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let retryAttempt = 0;
    let hasConnectedOnce = false;

    const scheduleReconnect = () => {
      if (disposed) return;
      const delayMs = Math.min(10000, 1000 * Math.pow(2, retryAttempt));
      retryAttempt += 1;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, delayMs);
    };

    const connect = () => {
      if (disposed) return;
      try {
        ws = new WebSocket(this.wsUrl);
      } catch {
        onConnectionChange?.(false);
        scheduleReconnect();
        return;
      }

      ws.onopen = () => {
        if (disposed) return;
        const isReconnect = hasConnectedOnce;
        hasConnectedOnce = true;
        retryAttempt = 0;
        onConnectionChange?.(true);

        if (isReconnect) {
          void this.getInitialSnapshot()
            .then((fresh) => {
              if (!disposed) {
                onEvent({
                  type: 'snapshot',
                  timestamp: new Date().toISOString(),
                  payload: fresh,
                });
              }
            })
            .catch(() => {
              // Initial WS snapshot frame will still arrive from server
            });
        }
      };

      ws.onmessage = (event: MessageEvent<string>) => {
        if (disposed) return;
        try {
          const parsed = JSON.parse(event.data) as WsEventEnvelope;
          if (parsed && typeof parsed.type === 'string') {
            onEvent(parsed);
          }
        } catch {
          // Ignore malformed WS frame
        }
      };

      ws.onerror = () => {
        // Let onclose drive exponential backoff cleanly
      };

      ws.onclose = () => {
        if (disposed) return;
        onConnectionChange?.(false);
        scheduleReconnect();
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      try {
        ws?.close();
      } catch {
        // Ignore close errors
      }
    };
  }

  async resolveApproval(
    approvalId: string,
    approved: boolean
  ): Promise<ActionResult> {
    const res = await this.requestJson<{
      approvalId?: string;
      status: string;
      approved: boolean;
    }>(`/api/approvals/${encodeURIComponent(approvalId)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ approved }),
    });
    return {
      ok: true,
      message: res.approved
        ? 'Acción de agente aprobada.'
        : 'Acción de agente rechazada.',
    };
  }

  async executeUndo(undoPayload: Record<string, unknown>): Promise<ActionResult> {
    return this.requestJson<ActionResult>('/api/actions/undo', {
      method: 'POST',
      body: JSON.stringify(undoPayload),
    });
  }

  async toggleIdleGuard(): Promise<IdleGuardState> {
    return this.requestJson<IdleGuardState>('/api/system/idle-guard/toggle', {
      method: 'POST',
    });
  }

  async controlService(
    serviceId: string,
    action: 'start' | 'stop' | 'restart'
  ): Promise<ServiceItem> {
    return this.requestJson<ServiceItem>(
      `/api/services/${encodeURIComponent(serviceId)}/${action}`,
      { method: 'POST' }
    );
  }

  async getServiceLogs(
    serviceId: string,
    lines = 80
  ): Promise<ServiceLogsResponse> {
    const clamped = Math.max(1, Math.min(80, Math.floor(lines)));
    return this.requestJson<ServiceLogsResponse>(
      `/api/services/${encodeURIComponent(serviceId)}/logs?lines=${clamped}`
    );
  }

  async registerScript(payload: RegisterScriptPayload): Promise<ServiceItem> {
    return this.requestJson<ServiceItem>('/api/services', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async toggleMcpServer(serverId: string): Promise<McpServer[]> {
    return this.requestJson<McpServer[]>(
      `/api/mcp/servers/${encodeURIComponent(serverId)}/toggle`,
      { method: 'POST' }
    );
  }

  async applyMcpProfile(profileId: McpProfileId): Promise<McpServer[]> {
    return this.requestJson<McpServer[]>(
      `/api/mcp/profiles/${encodeURIComponent(profileId)}/apply`,
      { method: 'POST' }
    );
  }

  async safeRestartClient(): Promise<ActionResult> {
    return this.requestJson<ActionResult>('/api/mcp/client/safe-restart', {
      method: 'POST',
    });
  }

  async setSimulatedActiveAgents(count: number): Promise<AgentOrchestrationState> {
    return this.fallback.setSimulatedActiveAgents(count);
  }

  async runProjectAction(
    projectId: string,
    action: ProjectActionType
  ): Promise<ActionResult> {
    return this.requestJson<ActionResult>(
      `/api/projects/${encodeURIComponent(projectId)}/action`,
      {
        method: 'POST',
        body: JSON.stringify({ action }),
      }
    );
  }

  triggerAgentSimulation(
    onTick: (state: AgentOrchestrationState) => void
  ): () => void {
    try {
      const ws = new WebSocket(this.wsUrl);
      ws.onmessage = (event: MessageEvent<string>) => {
        try {
          const parsed = JSON.parse(event.data) as {
            type?: string;
            payload?: { agents?: AgentOrchestrationState };
          };
          if (parsed.type === 'agent_tick' && parsed.payload?.agents) {
            onTick(parsed.payload.agents);
          }
        } catch {
          // Ignore malformed frame
        }
      };
      return () => {
        ws.close();
      };
    } catch {
      return this.fallback.triggerAgentSimulation(onTick);
    }
  }

  async addIdea(text: string, source: 'text' | 'voice'): Promise<IdeaNote> {
    return this.requestJson<IdeaNote>('/api/ideas', {
      method: 'POST',
      body: JSON.stringify({ text, source }),
    });
  }

  async deleteIdea(ideaId: string): Promise<IdeaNote[]> {
    return this.requestJson<IdeaNote[]>(
      `/api/ideas/${encodeURIComponent(ideaId)}`,
      { method: 'DELETE' }
    );
  }

  async batchTriageInbox(): Promise<{ updatedIdeas: IdeaNote[]; movedCount: number }> {
    return this.requestJson<{ updatedIdeas: IdeaNote[]; movedCount: number }>(
      '/api/ideas/batch-triage',
      { method: 'POST' }
    );
  }

  async selectCareerTrack(trackId: string): Promise<string> {
    const res = await this.requestJson<{ activeTrackId: string }>(
      '/api/career/select',
      {
        method: 'POST',
        body: JSON.stringify({ trackId }),
      }
    );
    return res.activeTrackId;
  }

  async advanceCareerStep(trackId: string): Promise<CareerTrack[]> {
    return this.requestJson<CareerTrack[]>(
      `/api/career/${encodeURIComponent(trackId)}/advance`,
      { method: 'POST' }
    );
  }

  async addCareerTrack(
    name: string,
    firstMilestone: string,
    totalSteps: number
  ): Promise<{ tracks: CareerTrack[]; activeId: string }> {
    return this.requestJson<{ tracks: CareerTrack[]; activeId: string }>(
      '/api/career/tracks',
      {
        method: 'POST',
        body: JSON.stringify({ name, firstMilestone, totalSteps }),
      }
    );
  }
}

export function canProbeLocalhostSafely(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  const isLocalHost = host === '127.0.0.1' || host === 'localhost';
  const isPyWebView = Boolean(window.pywebview?.api);
  // Auto-probe localhost inside pywebview, local Vite dev (:5173), or backend-served UI (:8765).
  // Skip auto-probe on HTTPS preview iframes or port 3000 preview container to keep console clean.
  return (
    isPyWebView ||
    (isLocalHost &&
      window.location.protocol === 'http:' &&
      (window.location.port === '8765' || window.location.port === '5173'))
  );
}

export async function probeLocalBackendHealth(
  timeoutMs = 1200
): Promise<boolean> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return false;
  }
  // Avoid mixed-content console errors on HTTPS preview origins unless running inside pywebview.
  if (window.location.protocol === 'https:' && !window.pywebview?.api) {
    return false;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${LOCAL_API_BASE}/api/health`, {
      method: 'GET',
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function createInitialConnectionState(): ConnectionState {
  return {
    mode: 'mock',
    endpoint: LOCAL_API_BASE,
    wsEndpoint: LOCAL_WS_URL,
    connected: false,
    checking: false,
    lastCheckedAt: null,
  };
}
