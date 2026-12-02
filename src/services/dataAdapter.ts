import type {
  ActionResult,
  AgentOrchestrationState,
  CareerTrack,
  ConnectionState,
  DesktopIntegrationActionResult,
  DesktopIntegrationStatus,
  GitCheckpointResponse,
  IdeaNote,
  IdleGuardState,
  INodeDeckAdapter,
  LocalConfigReloadResult,
  LocalConfigStatus,
  McpProfile,
  McpProfileId,
  McpServer,
  McpStatusResponse,
  NodeDeckSnapshot,
  PathValidationItem,
  ProjectActionType,
  ProjectContextResponse,
  ProjectEntry,
  RegisterScriptPayload,
  RuntimeSettings,
  ServiceItem,
  ServiceLogsResponse,
  StopDetectedServiceResult,
  StorageCleanPayload,
  StorageCleanResponse,
  StorageCleanTargetResult,
  StorageScanState,
  StorageTargetItem,
  StorageTier,
  UpdateCareerTrackPayload,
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

const DEFAULT_MOCK_SETTINGS: RuntimeSettings = {
  mcpDirectory: 'C:\\Dev\\Tools\\MCPs',
  mcpSwitchScript: 'C:\\Dev\\Tools\\Scripts\\mcp_switch.py',
  mcpClientConfigPath: '',
  scriptsDir: 'C:\\Dev\\Tools\\Scripts',
  transcriptPath: '',
  scanRoots: [
    'C:\\Dev\\Development',
    'C:\\Dev\\Desarrollo con Inteligencia Artificial',
    'C:\\Dev\\Tools\\MCPs',
  ],
  obsidianDailyDir: '',
  hideCareerBar: false,
  theme: 'plum-rose',
  jellyfinUrl: 'http://127.0.0.1:8096',
  jellyfinApiKey: '',
  jellyfinEnabled: true,
  lowDiskThresholdGb: 20,
  devInactiveDays: 30,
};

function isDangerousStoragePathClient(rawPath: string): string | null {
  const clean = rawPath.trim().replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
  if (!clean) return 'La ruta es obligatoria.';
  if (/^[a-z]:$/.test(clean) || clean === '') {
    return 'No se permite la raíz de una unidad.';
  }
  const winMatch = clean.match(/^([a-z]):\\(.*)$/);
  if (winMatch) {
    const parts = winMatch[2].split('\\').filter(Boolean);
    if (parts.length === 0) return 'No se permite la raíz de una unidad.';
    const blockedFirst = new Set([
      'windows',
      'program files',
      'program files (x86)',
      'programdata',
      'system volume information',
      '$recycle.bin',
    ]);
    if (blockedFirst.has(parts[0])) {
      return `Directorio protegido del sistema: ${parts[0]}.`;
    }
    if (parts[0] === 'users' && parts.length <= 2) {
      return 'No se permite la raíz del perfil de usuario.';
    }
  }
  return null;
}

function recalculateMockStorage(
  storage: StorageScanState,
  settings: RuntimeSettings
): StorageScanState {
  const thresholdGb = Math.max(1, Number(settings.lowDiskThresholdGb ?? 20));
  const inactiveDays = Math.max(1, Number(settings.devInactiveDays ?? 30));
  const byTier: Record<StorageTier, number> = {
    media_caches: 0,
    safe_temps: 0,
    dev_artifacts: 0,
  };

  for (const target of storage.targets) {
    if (target.enabled && !target.lockedReason) {
      byTier[target.tier] += target.bytes;
    }
  }

  const totalBytes = byTier.media_caches + byTier.safe_temps + byTier.dev_artifacts;
  const lowDiskAlert = storage.disk.totalGb > 0 && storage.disk.freeGb < thresholdGb;
  const jellyfinEnabled = Boolean(settings.jellyfinEnabled);

  return {
    ...storage,
    disk: {
      ...storage.disk,
      thresholdGb,
    },
    lowDiskAlert,
    reclaimableBytes: totalBytes,
    reclaimableMb: Number((totalBytes / (1024 * 1024)).toFixed(1)),
    reclaimableGb: Number((totalBytes / (1024 * 1024 * 1024)).toFixed(2)),
    reclaimableMbByCategory: {
      media_caches: Number((byTier.media_caches / (1024 * 1024)).toFixed(1)),
      safe_temps: Number((byTier.safe_temps / (1024 * 1024)).toFixed(1)),
      dev_artifacts: Number((byTier.dev_artifacts / (1024 * 1024)).toFixed(1)),
    },
    devInactiveDays: inactiveDays,
    jellyfin: {
      ...storage.jellyfin,
      enabled: jellyfinEnabled,
      online: jellyfinEnabled ? storage.jellyfin.online : false,
    },
    scannedAt: nowDateTimeLabel(),
  };
}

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
    if (!this.state.settings) {
      this.state.settings = deepClone(DEFAULT_MOCK_SETTINGS);
    }
    if (!this.state.agents.monitoredPaths) {
      this.state.agents.monitoredPaths = [...this.state.settings.scanRoots];
    }
    if (!this.state.agents.monitoredPatterns) {
      this.state.agents.monitoredPatterns = [
        'claude',
        'codex',
        'cursor',
        'antigravity',
        'blender-mcp',
        'fastmcp',
      ];
    }
  }

  async getInitialSnapshot(): Promise<NodeDeckSnapshot> {
    return deepClone(this.state);
  }

  async getSettings(): Promise<RuntimeSettings> {
    return deepClone(this.state.settings ?? DEFAULT_MOCK_SETTINGS);
  }

  async updateSettings(patch: Partial<RuntimeSettings>): Promise<RuntimeSettings> {
    const current = this.state.settings ?? deepClone(DEFAULT_MOCK_SETTINGS);
    const next: RuntimeSettings = {
      ...current,
      ...patch,
      scanRoots: patch.scanRoots
        ? patch.scanRoots.map((s) => s.trim()).filter(Boolean)
        : current.scanRoots,
    };
    this.state.settings = next;
    this.state.hideCareerBar = next.hideCareerBar;
    this.state.agents.monitoredPaths = [...next.scanRoots];
    if (this.state.storage) {
      this.state.storage = recalculateMockStorage(this.state.storage, next);
      this.state.lowDiskAlert = this.state.storage.lowDiskAlert;
    }
    return deepClone(next);
  }

  async validateSettingsPaths(
    candidate?: Partial<RuntimeSettings>
  ): Promise<PathValidationItem[]> {
    const cfg = { ...(this.state.settings ?? DEFAULT_MOCK_SETTINGS), ...(candidate ?? {}) };
    const mk = (
      key: string,
      label: string,
      path: string,
      optional = false
    ): PathValidationItem => {
      const clean = path.trim();
      if (!clean) {
        return {
          key,
          label,
          path: '',
          status: optional ? 'empty' : 'missing',
          detail: optional ? 'Opcional' : 'Sin ruta',
        };
      }
      return {
        key,
        label,
        path: clean,
        status: 'ok',
        detail: 'Validado (Mock)',
      };
    };

    return [
      mk('mcpDirectory', 'Carpeta MCP', cfg.mcpDirectory),
      mk('scriptsDir', 'Carpeta Scripts', cfg.scriptsDir ?? '', true),
      mk('mcpSwitchScript', 'Script MCP Switch', cfg.mcpSwitchScript, true),
      mk('mcpClientConfigPath', 'Config JSON cliente', cfg.mcpClientConfigPath, true),
      mk('transcriptPath', 'Logs JSONL', cfg.transcriptPath, true),
      mk('obsidianDailyDir', 'Obsidian Daily', cfg.obsidianDailyDir, true),
      {
        key: 'scanRoots',
        label: 'Raíces de proyectos',
        path: cfg.scanRoots.join(', '),
        status: cfg.scanRoots.length > 0 ? 'ok' : 'missing',
        detail:
          cfg.scanRoots.length > 0
            ? `${cfg.scanRoots.length}/${cfg.scanRoots.length} rutas (Mock)`
            : 'Sin rutas',
      },
    ];
  }

  async resolveApproval(
    _approvalId: string,
    approved: boolean
  ): Promise<ActionResult> {
    return {
      ok: true,
      message: approved
        ? 'Aprobación simulada en Mock.'
        : 'Acción rechazada en Mock.',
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
      return { ok: true, message: 'Idea revertida.' };
    }
    if ((action === 'stop_service' || action === 'start_service') && serviceId) {
      await this.controlService(
        serviceId,
        action === 'stop_service' ? 'stop' : 'start'
      );
      return { ok: true, message: 'Servicio revertido.' };
    }
    if (action === 'delete_service' && serviceId) {
      this.state.services = this.state.services.filter(
        (svc) => svc.id !== serviceId
      );
      return { ok: true, message: 'Script eliminado.' };
    }
    return { ok: false, message: 'Acción no soportada.' };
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
        `[${stamp}] Reinicio limpio (PID ${target.pid})`,
      ];
    }

    return deepClone(target);
  }

  async stopDetectedService(pid: number): Promise<StopDetectedServiceResult> {
    const current = this.state.detectedServices ?? [];
    const target = current.find((item) => item.pid === pid);
    if (!target) {
      return {
        ok: false,
        message: `Proceso PID ${pid} no encontrado.`,
        detectedServices: deepClone(current),
      };
    }
    this.state.detectedServices = current.filter((item) => item.pid !== pid);
    return {
      ok: true,
      message: `${target.name} (:${target.port}) detenido.`,
      detectedServices: deepClone(this.state.detectedServices),
    };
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
          ? `[${nowTimeLabel()}] Auto-inicio habilitado`
          : `[${nowTimeLabel()}] Listo para iniciar`,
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

  async rescanMcp(): Promise<McpStatusResponse> {
    return {
      servers: deepClone(this.state.mcpServers),
      profiles: deepClone(this.state.mcpProfiles),
      mcpDirectory: this.state.settings?.mcpDirectory,
      switchScript: this.state.settings?.mcpSwitchScript,
      configPath: this.state.settings?.mcpClientConfigPath,
    };
  }

  async createMcpProfile(
    label: string,
    description: string,
    serverIds: string[]
  ): Promise<McpProfile[]> {
    const cleanLabel = label.trim();
    const baseId = slugifyScriptId(cleanLabel) || 'perfil';
    const id = this.state.mcpProfiles.some((p) => p.id === baseId)
      ? `${baseId}-${Date.now().toString().slice(-3)}`
      : baseId;
    const created: McpProfile = {
      id,
      label: cleanLabel,
      description: description.trim(),
      serverIds: [...serverIds],
    };
    this.state.mcpProfiles = [...this.state.mcpProfiles, created];
    return deepClone(this.state.mcpProfiles);
  }

  async updateMcpProfile(
    profileId: string,
    label: string,
    description: string,
    serverIds: string[]
  ): Promise<McpProfile[]> {
    this.state.mcpProfiles = this.state.mcpProfiles.map((p) =>
      p.id === profileId
        ? { ...p, label: label.trim(), description: description.trim(), serverIds: [...serverIds] }
        : p
    );
    return deepClone(this.state.mcpProfiles);
  }

  async deleteMcpProfile(profileId: string): Promise<McpProfile[]> {
    this.state.mcpProfiles = this.state.mcpProfiles.filter((p) => p.id !== profileId);
    return deepClone(this.state.mcpProfiles);
  }

  async safeRestartClient(): Promise<ActionResult> {
    if (this.state.agents.activeAgentsCount > 0) {
      return {
        ok: false,
        message: `Bloqueado: ${this.state.agents.activeAgentsCount} agente activo.`,
      };
    }

    const enabledCount = this.state.mcpServers.filter((s) => s.enabled).length;
    return {
      ok: true,
      message: `Cliente reiniciado (${enabledCount} MCP activos).`,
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
          title: safeCount > 0 ? 'Reinicio retenido' : 'Reinicio disponible',
          detail:
            safeCount > 0
              ? `${safeCount} agente activo.`
              : 'Sin sesiones activas.',
          timestamp: nowTimeLabel(),
        },
        ...this.state.agents.advisorFeed.slice(0, 4),
      ],
    };
    return deepClone(this.state.agents);
  }

  async setAgentsLockOverride(
    overrideCount: number | null
  ): Promise<AgentOrchestrationState> {
    if (overrideCount === null) {
      return this.setSimulatedActiveAgents(1);
    }
    return this.setSimulatedActiveAgents(overrideCount);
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
      'open-folder': `Carpeta abierta: ${project.name}`,
      terminal: `Terminal: ${project.name}`,
      ide: `IDE abierto: ${project.name}`,
      'run-dev': `Dev iniciado: ${project.name}`,
    };

    if (action === 'run-dev' && project.activePort === null) {
      project.activePort = 5173;
    }

    return { ok: true, message: labels[action] };
  }

  async getProjectContext(projectId: string): Promise<ProjectContextResponse> {
    const project = this.state.projects.find((p) => p.id === projectId);
    if (!project) {
      throw new Error('Proyecto no encontrado.');
    }
    const markdown = [
      `# Proyecto: ${project.name}`,
      `- Ruta: \`${project.fullPath}\``,
      `- Rama Git: \`${project.gitBranch}\``,
      '',
      '## Estructura (2 niveles)',
      '```text',
      'src/',
      '  App.tsx',
      '  main.tsx',
      'package.json',
      '```',
      '',
      '## Git status',
      project.dirtyFiles > 0
        ? `\`\`\`text\n M src/App.tsx (${project.dirtyFiles} cambios locales)\n\`\`\``
        : '_Limpio._',
      '',
      '## Scripts',
      '- `npm run dev`: `vite`',
      '- `npm run build`: `vite build`',
    ].join('\n');

    return {
      ok: true,
      projectId: project.id,
      projectName: project.name,
      markdown,
      charCount: markdown.length,
    };
  }

  async createProjectCheckpoint(projectId: string): Promise<GitCheckpointResponse> {
    const project = this.state.projects.find((p) => p.id === projectId);
    if (!project) {
      return {
        ok: false,
        created: false,
        label: null,
        message: 'Proyecto no encontrado.',
      };
    }
    if (project.dirtyFiles === 0) {
      return {
        ok: true,
        created: false,
        label: null,
        message: 'Sin cambios pendientes.',
      };
    }
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const label = `nodedeck-checkpoint-${stamp}`;
    return {
      ok: true,
      created: true,
      label,
      message: `Checkpoint ${label} guardado.`,
    };
  }

  async triggerSelfUpdate(): Promise<ActionResult> {
    return {
      ok: true,
      message: 'Actualización simulada (ejecuta update.ps1 en escritorio local).',
    };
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
      statuses: [
        'running' | 'verifying' | 'completed',
        'idle' | 'running' | 'verifying' | 'completed',
        'idle' | 'running' | 'verifying' | 'completed',
      ];
      tokens: [number, number, number];
      event?: { actor: string; action: string; filePath?: string };
      advisor?: { severity: 'ok' | 'warn' | 'info'; title: string; detail: string };
    }> = [
      {
        elapsed: 4,
        files: 2,
        active: 3,
        status: 'running',
        routingSummary: '3 ramas paralelas activas',
        progress: [25, 10, 5],
        statuses: ['running', 'running', 'idle'],
        tokens: [1_840, 920, 310],
        event: {
          actor: 'Orquestador',
          action: `Sesión sess-${sessionNum} iniciada`,
        },
      },
      {
        elapsed: 16,
        files: 4,
        active: 3,
        status: 'running',
        routingSummary: 'Mapa listo · pruebas en curso',
        progress: [72, 44, 28],
        statuses: ['running', 'running', 'running'],
        tokens: [4_950, 5_120, 3_480],
        event: {
          actor: 'Repo Mapper',
          action: 'Contratos sincronizados',
          filePath: 'src/services/dataAdapter.ts',
        },
      },
      {
        elapsed: 29,
        files: 6,
        active: 2,
        status: 'running',
        routingSummary: 'Verificando pruebas y tipos',
        progress: [100, 80, 66],
        statuses: ['completed', 'running', 'verifying'],
        tokens: [6_610, 9_840, 6_790],
        event: {
          actor: 'Test Runner',
          action: 'Suite unitaria aprobada',
          filePath: 'src/utils/nodedeck.test.ts',
        },
      },
      {
        elapsed: 41,
        files: 8,
        active: 1,
        status: 'running',
        routingSummary: 'Auditoría final',
        progress: [100, 100, 92],
        statuses: ['completed', 'completed', 'verifying'],
        tokens: [6_610, 12_140, 9_120],
      },
      {
        elapsed: 48,
        files: 8,
        active: 0,
        status: 'completed',
        routingSummary: 'Completado · reinicio libre',
        progress: [100, 100, 100],
        statuses: ['completed', 'completed', 'completed'],
        tokens: [6_610, 12_140, 9_640],
        event: {
          actor: 'Orquestador',
          action: 'Verificación completada',
        },
        advisor: {
          severity: 'ok',
          title: 'Sesión cerrada',
          detail: '0 agentes activos.',
        },
      },
    ];

    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];

    const applyStep = (idx: number) => {
      if (cancelled) return;
      const step = steps[idx];
      const stamp = nowTimeLabel();

      const nextSubagents = this.state.agents.subagents.map((sub, i) => ({
        ...sub,
        status: step.statuses[i] ?? sub.status,
        progress: step.progress[i] ?? sub.progress,
        tokens: step.tokens[i] ?? sub.tokens,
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
    for (let stepIndex = 1; stepIndex < steps.length; stepIndex += 1) {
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
    const projectSlugs = this.state.projects.map((p) => normalizeTagSlug(p.name));
    this.state.ideas = this.state.ideas.map((note) => {
      if (note.targetFile !== 'inbox.md') {
        return note;
      }
      const classified = classifyInboxForBatchTriage(note.rawText, projectSlugs);
      if (!classified.matched) {
        return note;
      }
      movedCount += 1;
      return {
        ...note,
        targetFile: classified.targetFile,
        matchedRule: classified.matchedRule,
        tags: classified.tags,
        status: 'categorized',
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
            ? 'Completado'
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
    const cleanMilestone = firstMilestone.trim() || 'Primer hito';
    const clampedSteps = Math.max(1, Math.min(30, Math.floor(totalSteps || 8)));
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

  async updateCareerTrack(
    trackId: string,
    patch: UpdateCareerTrackPayload
  ): Promise<{ tracks: CareerTrack[]; activeId: string }> {
    this.state.careerTracks = this.state.careerTracks.map((track) => {
      if (track.id !== trackId) return track;
      const nextTotal =
        patch.totalSteps !== undefined
          ? Math.max(1, Math.min(30, Math.floor(patch.totalSteps)))
          : track.totalSteps;
      const nextCompleted =
        patch.completedSteps !== undefined
          ? Math.max(0, Math.min(nextTotal, Math.floor(patch.completedSteps)))
          : Math.min(track.completedSteps, nextTotal);
      const nextMilestone =
        patch.currentMilestone !== undefined && patch.currentMilestone.trim()
          ? patch.currentMilestone.trim()
          : track.currentMilestone;
      return {
        ...track,
        name: patch.name !== undefined && patch.name.trim() ? patch.name.trim() : track.name,
        totalSteps: nextTotal,
        completedSteps: nextCompleted,
        currentMilestone: nextMilestone,
      };
    });
    return {
      tracks: deepClone(this.state.careerTracks),
      activeId: this.state.activeCareerTrackId,
    };
  }

  async deleteCareerTrack(
    trackId: string
  ): Promise<{ tracks: CareerTrack[]; activeId: string }> {
    this.state.careerTracks = this.state.careerTracks.filter(
      (track) => track.id !== trackId
    );
    if (this.state.activeCareerTrackId === trackId) {
      this.state.activeCareerTrackId = this.state.careerTracks[0]?.id ?? '';
    }
    return {
      tracks: deepClone(this.state.careerTracks),
      activeId: this.state.activeCareerTrackId,
    };
  }

  private ensureStorage(): StorageScanState {
    if (!this.state.storage) {
      const seed = createInitialMockSnapshot();
      this.state.storage = seed.storage!;
    }
    return this.state.storage;
  }

  async scanStorage(): Promise<StorageScanState> {
    const settings = this.state.settings ?? DEFAULT_MOCK_SETTINGS;
    const next = recalculateMockStorage(this.ensureStorage(), settings);
    this.state.storage = next;
    this.state.lowDiskAlert = next.lowDiskAlert;
    return deepClone(next);
  }

  async cleanStorage(payload: StorageCleanPayload): Promise<StorageCleanResponse> {
    const storage = this.ensureStorage();
    const settings = this.state.settings ?? DEFAULT_MOCK_SETTINGS;
    const categories: StorageTier[] =
      payload.categories && payload.categories.length > 0
        ? payload.categories
        : ['media_caches', 'safe_temps'];

    const selectedTargets = payload.targetIds
      ? storage.targets.filter((t) => payload.targetIds?.includes(t.id))
      : storage.targets.filter((t) => categories.includes(t.tier) && t.enabled);

    const includesDev =
      categories.includes('dev_artifacts') ||
      selectedTargets.some((t) => t.tier === 'dev_artifacts');

    if (includesDev && !payload.confirmDevArtifacts) {
      throw new Error(
        'Limpiar dev_artifacts requiere confirmación explícita (Nivel 2).'
      );
    }

    let freedBytes = 0;
    let deletedCount = 0;
    let skippedCount = 0;
    const results: StorageCleanTargetResult[] = [];
    const cleanedIds = new Set<string>();

    for (const target of selectedTargets) {
      if (target.id === 'jellyfin-native-tasks') {
        continue;
      }
      if (target.lockedReason) {
        skippedCount += 1;
        results.push({
          id: target.id,
          label: target.label,
          tier: target.tier,
          freedBytes: 0,
          deletedCount: 0,
          skippedCount: 1,
          skipped: target.lockedReason,
          detail: 'En uso',
        });
        continue;
      }
      freedBytes += target.bytes;
      deletedCount += Math.max(1, target.fileCount);
      cleanedIds.add(target.id);
      results.push({
        id: target.id,
        label: target.label,
        tier: target.tier,
        freedBytes: target.bytes,
        deletedCount: target.fileCount,
        skippedCount: 0,
        skipped: null,
        detail: null,
      });
    }

    let jellyfinResult: StorageCleanResponse['jellyfin'] = null;
    const wantsJellyfin =
      payload.includeJellyfin !== false &&
      storage.jellyfin.enabled &&
      (payload.targetIds
        ? payload.targetIds.includes('jellyfin-native-tasks')
        : categories.includes('media_caches'));

    if (wantsJellyfin) {
      if (storage.jellyfin.activeTranscodes > 0) {
        skippedCount += 1;
        jellyfinResult = {
          ok: false,
          skipped: 'active_transcodes',
          detail: 'Transcode activo en Jellyfin.',
          activeTranscodes: storage.jellyfin.activeTranscodes,
        };
      } else if (storage.jellyfin.online) {
        jellyfinResult = {
          ok: true,
          triggeredTasks: ['Clean Transcode Directory', 'Clean Cache Directory'],
          skipped: null,
          activeTranscodes: 0,
        };
      }
    }

    const freedGb = freedBytes / (1024 * 1024 * 1024);
    const nextFreeGb = Number(
      Math.min(storage.disk.totalGb, storage.disk.freeGb + freedGb).toFixed(2)
    );
    const nextUsedGb = Number(
      Math.max(0, storage.disk.totalGb - nextFreeGb).toFixed(2)
    );
    const nextUsedPercent =
      storage.disk.totalGb > 0
        ? Number(((nextUsedGb / storage.disk.totalGb) * 100).toFixed(1))
        : 0;

    storage.disk = {
      ...storage.disk,
      freeGb: nextFreeGb,
      usedGb: nextUsedGb,
      usedPercent: nextUsedPercent,
    };
    storage.targets = storage.targets.map((t) =>
      cleanedIds.has(t.id) ? { ...t, bytes: 0, sizeMb: 0, fileCount: 0 } : t
    );

    const updatedStorage = recalculateMockStorage(storage, settings);
    this.state.storage = updatedStorage;
    this.state.lowDiskAlert = updatedStorage.lowDiskAlert;

    return {
      ok: true,
      freedBytes,
      freedMb: Number((freedBytes / (1024 * 1024)).toFixed(1)),
      deletedCount,
      skippedCount,
      results,
      jellyfin: jellyfinResult,
      storage: deepClone(updatedStorage),
    };
  }

  async addStorageTarget(
    label: string,
    path: string,
    tier: StorageTier
  ): Promise<StorageScanState> {
    const cleanLabel = label.trim();
    const cleanPath = path.trim();
    if (!cleanLabel) throw new Error('El nombre de la carpeta es obligatorio.');
    const danger = isDangerousStoragePathClient(cleanPath);
    if (danger) throw new Error(danger);

    const storage = this.ensureStorage();
    const settings = this.state.settings ?? DEFAULT_MOCK_SETTINGS;
    if (
      storage.targets.some(
        (t) => t.path.toLowerCase() === cleanPath.toLowerCase()
      )
    ) {
      throw new Error('Esta carpeta ya está registrada.');
    }

    const newItem: StorageTargetItem = {
      id: `custom-${Date.now().toString(36)}`,
      label: cleanLabel.slice(0, 80),
      path: cleanPath,
      tier,
      level: tier === 'dev_artifacts' ? 2 : 1,
      exists: true,
      enabled: true,
      custom: true,
      bytes: 188_743_680,
      sizeMb: 180.0,
      fileCount: 42,
      appLock: null,
      lockedReason: null,
    };
    storage.targets = [...storage.targets, newItem];
    const updated = recalculateMockStorage(storage, settings);
    this.state.storage = updated;
    this.state.lowDiskAlert = updated.lowDiskAlert;
    return deepClone(updated);
  }

  async toggleStorageTarget(
    targetId: string,
    enabled?: boolean
  ): Promise<StorageScanState> {
    const storage = this.ensureStorage();
    const settings = this.state.settings ?? DEFAULT_MOCK_SETTINGS;
    storage.targets = storage.targets.map((t) =>
      t.id === targetId
        ? { ...t, enabled: enabled === undefined ? !t.enabled : enabled }
        : t
    );
    const updated = recalculateMockStorage(storage, settings);
    this.state.storage = updated;
    this.state.lowDiskAlert = updated.lowDiskAlert;
    return deepClone(updated);
  }

  async deleteStorageTarget(targetId: string): Promise<StorageScanState> {
    const storage = this.ensureStorage();
    const settings = this.state.settings ?? DEFAULT_MOCK_SETTINGS;
    storage.targets = storage.targets.filter(
      (t) => !(t.id === targetId && t.custom)
    );
    const updated = recalculateMockStorage(storage, settings);
    this.state.storage = updated;
    this.state.lowDiskAlert = updated.lowDiskAlert;
    return deepClone(updated);
  }

  async rescanProjects(): Promise<ProjectEntry[]> {
    return deepClone(this.state.projects);
  }

  private mockLocalConfigExists = false;
  private mockDesktopStatus: DesktopIntegrationStatus = {
    supported: false,
    platform: 'preview',
    hasNativeExe: false,
    exePath: 'NodeDeck.exe',
    iconPath: 'assets/nodedeck.ico',
    desktopShortcutExists: false,
    desktopShortcutPath: '',
    startMenuShortcutExists: false,
    startMenuShortcutPath: '',
    startupEnabled: false,
    startupMethod: 'none',
    startupPath: '',
  };

  async getLocalConfig(): Promise<LocalConfigStatus> {
    const settings = this.state.settings ?? DEFAULT_MOCK_SETTINGS;
    return {
      exists: this.mockLocalConfigExists,
      path: 'nodedeck.local.json',
      examplePath: 'nodedeck.local.example.json',
      modifiedAt: this.mockLocalConfigExists
        ? new Date().toISOString().slice(0, 19)
        : null,
      mtime: this.mockLocalConfigExists ? Date.now() / 1000 : 0,
      overrides: {},
      summary: {
        scanRootsCount: settings.scanRoots.length,
        extraServicesCount: 0,
        extraMcpServersCount: 0,
        agentPatternsCount: 0,
        mcpClientConfigPathsCount: 0,
      },
    };
  }

  async initLocalConfig(): Promise<LocalConfigStatus> {
    this.mockLocalConfigExists = true;
    return this.getLocalConfig();
  }

  async reloadLocalConfig(): Promise<LocalConfigReloadResult> {
    const base = await this.getLocalConfig();
    return {
      ...base,
      projectsCount: this.state.projects.length,
      mcpServersCount: this.state.mcpServers.length,
    };
  }

  async getDesktopIntegration(): Promise<DesktopIntegrationStatus> {
    return deepClone(this.mockDesktopStatus);
  }

  async setWindowsStartup(
    enabled: boolean
  ): Promise<DesktopIntegrationActionResult> {
    return {
      ok: false,
      message: enabled
        ? 'Disponible al ejecutar NodeDeck localmente en Windows 11.'
        : 'Disponible al ejecutar NodeDeck localmente en Windows 11.',
      status: deepClone(this.mockDesktopStatus),
    };
  }

  async installDesktopShortcuts(): Promise<DesktopIntegrationActionResult> {
    return {
      ok: false,
      message:
        'Ejecuta Instalar_NodeDeck_Escritorio.bat en tu PC Windows para crear los accesos directos.',
      status: deepClone(this.mockDesktopStatus),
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
        let detail = `Error HTTP ${response.status}`;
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
          // Keep HTTP status fallback
        }
        throw new Error(detail);
      }
      return (await response.json()) as T;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new Error('Timeout conectando con 127.0.0.1:8765.');
      }
      throw err;
    } finally {
      clearTimeout(timeout);
    }
  }

  async getInitialSnapshot(): Promise<NodeDeckSnapshot> {
    return this.requestJson<NodeDeckSnapshot>('/api/snapshot');
  }

  async getSettings(): Promise<RuntimeSettings> {
    return this.requestJson<RuntimeSettings>('/api/settings');
  }

  async updateSettings(patch: Partial<RuntimeSettings>): Promise<RuntimeSettings> {
    return this.requestJson<RuntimeSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
  }

  async validateSettingsPaths(
    candidate?: Partial<RuntimeSettings>
  ): Promise<PathValidationItem[]> {
    return this.requestJson<PathValidationItem[]>('/api/settings/validate', {
      method: 'POST',
      body: candidate ? JSON.stringify(candidate) : undefined,
    });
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
              // Initial WS snapshot frame will still arrive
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
        // Driven by onclose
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
      message: res.approved ? 'Acción aprobada.' : 'Acción rechazada.',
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

  async stopDetectedService(pid: number): Promise<StopDetectedServiceResult> {
    return this.requestJson<StopDetectedServiceResult>(
      `/api/services/detected/${encodeURIComponent(String(pid))}/stop`,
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

  async rescanMcp(): Promise<McpStatusResponse> {
    return this.requestJson<McpStatusResponse>('/api/mcp/rescan', {
      method: 'POST',
    });
  }

  async createMcpProfile(
    label: string,
    description: string,
    serverIds: string[]
  ): Promise<McpProfile[]> {
    return this.requestJson<McpProfile[]>('/api/mcp/profiles', {
      method: 'POST',
      body: JSON.stringify({ label, description, serverIds }),
    });
  }

  async updateMcpProfile(
    profileId: string,
    label: string,
    description: string,
    serverIds: string[]
  ): Promise<McpProfile[]> {
    return this.requestJson<McpProfile[]>(
      `/api/mcp/profiles/${encodeURIComponent(profileId)}`,
      {
        method: 'PUT',
        body: JSON.stringify({ label, description, serverIds }),
      }
    );
  }

  async deleteMcpProfile(profileId: string): Promise<McpProfile[]> {
    return this.requestJson<McpProfile[]>(
      `/api/mcp/profiles/${encodeURIComponent(profileId)}`,
      { method: 'DELETE' }
    );
  }

  async safeRestartClient(): Promise<ActionResult> {
    return this.requestJson<ActionResult>('/api/mcp/client/safe-restart', {
      method: 'POST',
    });
  }

  async setSimulatedActiveAgents(count: number): Promise<AgentOrchestrationState> {
    return this.setAgentsLockOverride(count);
  }

  async setAgentsLockOverride(
    overrideCount: number | null
  ): Promise<AgentOrchestrationState> {
    return this.requestJson<AgentOrchestrationState>('/api/agents/lock-override', {
      method: 'POST',
      body: JSON.stringify({ overrideCount }),
    });
  }

  async rescanProjects(): Promise<ProjectEntry[]> {
    return this.requestJson<ProjectEntry[]>('/api/projects/rescan', {
      method: 'POST',
    });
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

  async getProjectContext(projectId: string): Promise<ProjectContextResponse> {
    return this.requestJson<ProjectContextResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/context`
    );
  }

  async createProjectCheckpoint(projectId: string): Promise<GitCheckpointResponse> {
    return this.requestJson<GitCheckpointResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/checkpoint`,
      { method: 'POST' }
    );
  }

  async triggerSelfUpdate(): Promise<ActionResult> {
    return this.requestJson<ActionResult>('/api/system/update', {
      method: 'POST',
    });
  }

  async getLocalConfig(): Promise<LocalConfigStatus> {
    return this.requestJson<LocalConfigStatus>('/api/local-config');
  }

  async initLocalConfig(): Promise<LocalConfigStatus> {
    return this.requestJson<LocalConfigStatus>('/api/local-config/init', {
      method: 'POST',
    });
  }

  async reloadLocalConfig(): Promise<LocalConfigReloadResult> {
    return this.requestJson<LocalConfigReloadResult>('/api/local-config/reload', {
      method: 'POST',
    });
  }

  async getDesktopIntegration(): Promise<DesktopIntegrationStatus> {
    return this.requestJson<DesktopIntegrationStatus>(
      '/api/system/desktop-integration'
    );
  }

  async setWindowsStartup(
    enabled: boolean
  ): Promise<DesktopIntegrationActionResult> {
    return this.requestJson<DesktopIntegrationActionResult>(
      '/api/system/desktop-integration/startup',
      {
        method: 'POST',
        body: JSON.stringify({ enabled }),
      }
    );
  }

  async installDesktopShortcuts(
    includeStartup?: boolean
  ): Promise<DesktopIntegrationActionResult> {
    return this.requestJson<DesktopIntegrationActionResult>(
      '/api/system/desktop-integration/shortcuts',
      {
        method: 'POST',
        body: JSON.stringify(
          includeStartup === undefined ? {} : { includeStartup }
        ),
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

  async updateCareerTrack(
    trackId: string,
    patch: UpdateCareerTrackPayload
  ): Promise<{ tracks: CareerTrack[]; activeId: string }> {
    return this.requestJson<{ tracks: CareerTrack[]; activeId: string }>(
      `/api/career/tracks/${encodeURIComponent(trackId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
  }

  async deleteCareerTrack(
    trackId: string
  ): Promise<{ tracks: CareerTrack[]; activeId: string }> {
    return this.requestJson<{ tracks: CareerTrack[]; activeId: string }>(
      `/api/career/tracks/${encodeURIComponent(trackId)}`,
      { method: 'DELETE' }
    );
  }

  async scanStorage(): Promise<StorageScanState> {
    return this.requestJson<StorageScanState>('/api/storage/scan');
  }

  async cleanStorage(payload: StorageCleanPayload): Promise<StorageCleanResponse> {
    return this.requestJson<StorageCleanResponse>('/api/storage/clean', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async addStorageTarget(
    label: string,
    path: string,
    tier: StorageTier
  ): Promise<StorageScanState> {
    return this.requestJson<StorageScanState>('/api/storage/targets', {
      method: 'POST',
      body: JSON.stringify({ label, path, tier }),
    });
  }

  async toggleStorageTarget(
    targetId: string,
    enabled?: boolean
  ): Promise<StorageScanState> {
    return this.requestJson<StorageScanState>(
      `/api/storage/targets/${encodeURIComponent(targetId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
      }
    );
  }

  async deleteStorageTarget(targetId: string): Promise<StorageScanState> {
    return this.requestJson<StorageScanState>(
      `/api/storage/targets/${encodeURIComponent(targetId)}`,
      { method: 'DELETE' }
    );
  }
}

export function canProbeLocalhostSafely(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  const isLocalHost = host === '127.0.0.1' || host === 'localhost';
  const isPyWebView = Boolean(window.pywebview?.api);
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
