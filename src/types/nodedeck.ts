export type ThemeMode = 'dark' | 'light';

export type NavTabId = 'control' | 'projects' | 'agents' | 'ideas';

export type ConnectionMode = 'mock' | 'local';

export interface ConnectionState {
  mode: ConnectionMode;
  endpoint: string;
  wsEndpoint: string;
  connected: boolean;
  checking: boolean;
  lastCheckedAt: string | null;
}

export interface RuntimeSettings {
  mcpDirectory: string;
  mcpSwitchScript: string;
  mcpClientConfigPath: string;
  transcriptPath: string;
  scanRoots: string[];
  obsidianDailyDir: string;
  hideCareerBar: boolean;
}

export interface PathValidationItem {
  key: string;
  label: string;
  path: string;
  status: 'ok' | 'missing' | 'empty';
  detail: string;
}

export interface IdleGuardState {
  armed: boolean;
  timeoutSeconds: number;
}

export interface DailyTokenPoint {
  dayLabel: string;
  dateIso: string;
  tokens: number;
  sessions: number;
}

export interface HourlyVelocityPoint {
  hour: number;
  label: string;
  tokens: number;
  activeTools: number;
}

export interface LocalTelemetry {
  sourceFile: string;
  todayTokens: number;
  dailySoftTarget: number;
  activeSessionsToday: number;
  topModel: string;
  activeToolsCount: number;
  weeklyTrend: DailyTokenPoint[];
  intradayVelocity: HourlyVelocityPoint[];
}

export type ServiceStatus = 'RUNNING' | 'STOPPED' | 'ERROR';

export type ServicePolicy = 'ephemeral' | 'on-demand' | 'persistent';

export interface ServiceItem {
  id: string;
  name: string;
  command: string;
  cwd: string;
  autoStart: boolean;
  policy?: ServicePolicy;
  status: ServiceStatus;
  cpuPercent: number;
  ramMb: number;
  pid: number | null;
  uptimeSeconds: number;
  logs: string[];
}

export interface RegisterScriptPayload {
  name: string;
  command: string;
  cwd: string;
  autoStart: boolean;
}

export type McpProfileId = string;

export interface McpServer {
  id: string;
  name: string;
  transport: 'stdio' | 'sse';
  enabled: boolean;
  estimatedContextTokens: number;
  toolsCount: number;
  profiles: McpProfileId[];
  source?: string;
}

export interface McpProfile {
  id: McpProfileId;
  label: string;
  description?: string;
  serverIds: string[];
}

export interface McpStatusResponse {
  servers: McpServer[];
  profiles: McpProfile[];
  configPath?: string;
  mcpDirectory?: string;
  switchScript?: string;
  estimatedContextTokens?: number;
}

export type ProjectEnvironment = 'development' | 'ai-dev';

export type TechStackTag =
  | 'Python'
  | 'React'
  | 'Minecraft/Packwiz'
  | 'Docker'
  | 'FastAPI';

export type ProjectActionType = 'open-folder' | 'terminal' | 'ide' | 'run-dev';

export interface ProjectEntry {
  id: string;
  name: string;
  environment: ProjectEnvironment;
  rootPath: string;
  fullPath: string;
  stack: TechStackTag[];
  gitBranch: string;
  dirtyFiles: number;
  activePort: number | null;
  lastModifiedLabel: string;
  lastModifiedMinutesAgo: number;
}

export type SubagentStatus = 'idle' | 'running' | 'verifying' | 'completed';

export interface SubagentNode {
  id: string;
  name: string;
  role: string;
  model: string;
  status: SubagentStatus;
  progress: number;
  tokens: number;
  currentTarget: string;
  pid?: number;
  ramMb?: number;
  elapsedSeconds?: number;
  kind?: 'host' | 'mcp';
}

export interface RoutingDecision {
  id: string;
  summary: string;
  strategy: string;
  activeForks: number;
  updatedAt: string;
}

export interface AdvisorNote {
  id: string;
  severity: 'ok' | 'warn' | 'info';
  title: string;
  detail: string;
  timestamp: string;
}

export interface AgentTimelineEvent {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  filePath?: string;
}

export interface RecentFileEvent {
  path: string;
  action: string;
  timestamp: string;
}

export interface AgentOrchestrationState {
  sessionId: string;
  status: 'idle' | 'running' | 'completed';
  model: string;
  effortLevel: 'Bajo' | 'Medio' | 'Alto';
  elapsedSeconds: number;
  filesTouched: number;
  activeAgentsCount: number;
  routing: RoutingDecision;
  subagents: SubagentNode[];
  advisorFeed: AdvisorNote[];
  timeline: AgentTimelineEvent[];
  monitoredPaths?: string[];
  monitoredPatterns?: string[];
  recentFiles?: RecentFileEvent[];
}

export type StandardIdeaTargetFile =
  | 'minecraft.md'
  | 'web.md'
  | 'nodedeck.md'
  | 'career.md'
  | 'inbox.md';

export type IdeaTargetFile = StandardIdeaTargetFile | (string & {});

export interface IdeaNote {
  id: string;
  rawText: string;
  cleanText: string;
  targetFile: IdeaTargetFile;
  matchedRule: string;
  tags: string[];
  status?: 'inbox' | 'categorized';
  createdAt: string;
  source: 'text' | 'voice';
  triagedByBatch?: boolean;
  obsidianSynced?: boolean;
}

export interface PendingApproval {
  id: string;
  action: string;
  actor: string;
  summary: string;
  paramsPreview: Record<string, string | number | boolean>;
  createdAt: string;
  expiresAt: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
}

export interface CareerTrack {
  id: string;
  name: string;
  completedSteps: number;
  totalSteps: number;
  currentMilestone: string;
  milestones: string[];
  streakDays: number;
}

export interface UpdateCareerTrackPayload {
  name?: string;
  currentMilestone?: string;
  totalSteps?: number;
  completedSteps?: number;
}

export interface ToastMessage {
  id: string;
  tone: 'info' | 'success' | 'warn' | 'error';
  message: string;
  actor?: 'agent' | 'user';
  action?: string;
  undoable?: boolean;
  undoPayload?: Record<string, unknown>;
}

export interface ActionResult {
  ok: boolean;
  message: string;
}

export interface ServiceLogsResponse {
  serviceId: string;
  status: ServiceStatus | string;
  lines: string[];
}

export interface NodeDeckSnapshot {
  telemetry: LocalTelemetry;
  services: ServiceItem[];
  mcpServers: McpServer[];
  mcpProfiles: McpProfile[];
  projects: ProjectEntry[];
  agents: AgentOrchestrationState;
  ideas: IdeaNote[];
  careerTracks: CareerTrack[];
  activeCareerTrackId: string;
  idleGuard: IdleGuardState;
  pendingApprovals?: PendingApproval[];
  settings?: RuntimeSettings;
  hideCareerBar?: boolean;
}

export type WsEventType =
  | 'snapshot'
  | 'pong'
  | 'service_updated'
  | 'agent_tick'
  | 'telemetry_updated'
  | 'idea_added'
  | 'idea_deleted'
  | 'approval_requested'
  | 'approval_resolved'
  | 'mcp_updated'
  | 'career_updated'
  | 'idle_guard_updated'
  | 'settings_updated'
  | 'agent_action_toast';

export interface WsEventPayload extends Partial<NodeDeckSnapshot> {
  approval?: PendingApproval;
  approvalId?: string;
  id?: string;
  idea?: IdeaNote;
  ideaId?: string;
  status?: 'approved' | 'rejected' | 'expired' | string;
  approved?: boolean;
  action?: string;
  actor?: 'agent' | 'user' | string;
  summary?: string;
  undoable?: boolean;
  undoPayload?: Record<string, unknown>;
}

export interface WsEventEnvelope {
  type: WsEventType;
  timestamp: string;
  payload: WsEventPayload;
}

export interface INodeDeckAdapter {
  readonly mode: ConnectionMode;
  getInitialSnapshot(): Promise<NodeDeckSnapshot>;
  subscribeEvents?(
    onEvent: (envelope: WsEventEnvelope) => void,
    onConnectionChange?: (connected: boolean) => void
  ): () => void;
  getSettings(): Promise<RuntimeSettings>;
  updateSettings(patch: Partial<RuntimeSettings>): Promise<RuntimeSettings>;
  validateSettingsPaths(
    candidate?: Partial<RuntimeSettings>
  ): Promise<PathValidationItem[]>;
  resolveApproval(approvalId: string, approved: boolean): Promise<ActionResult>;
  executeUndo(undoPayload: Record<string, unknown>): Promise<ActionResult>;
  toggleIdleGuard(): Promise<IdleGuardState>;
  controlService(
    serviceId: string,
    action: 'start' | 'stop' | 'restart'
  ): Promise<ServiceItem>;
  getServiceLogs(serviceId: string, lines?: number): Promise<ServiceLogsResponse>;
  registerScript(payload: RegisterScriptPayload): Promise<ServiceItem>;
  toggleMcpServer(serverId: string): Promise<McpServer[]>;
  applyMcpProfile(profileId: McpProfileId): Promise<McpServer[]>;
  rescanMcp(): Promise<McpStatusResponse>;
  createMcpProfile(
    label: string,
    description: string,
    serverIds: string[]
  ): Promise<McpProfile[]>;
  updateMcpProfile(
    profileId: string,
    label: string,
    description: string,
    serverIds: string[]
  ): Promise<McpProfile[]>;
  deleteMcpProfile(profileId: string): Promise<McpProfile[]>;
  safeRestartClient(): Promise<ActionResult>;
  setSimulatedActiveAgents(count: number): Promise<AgentOrchestrationState>;
  runProjectAction(
    projectId: string,
    action: ProjectActionType
  ): Promise<ActionResult>;
  triggerAgentSimulation(
    onTick: (state: AgentOrchestrationState) => void
  ): () => void;
  addIdea(text: string, source: 'text' | 'voice'): Promise<IdeaNote>;
  deleteIdea(ideaId: string): Promise<IdeaNote[]>;
  batchTriageInbox(): Promise<{ updatedIdeas: IdeaNote[]; movedCount: number }>;
  selectCareerTrack(trackId: string): Promise<string>;
  advanceCareerStep(trackId: string): Promise<CareerTrack[]>;
  addCareerTrack(
    name: string,
    firstMilestone: string,
    totalSteps: number
  ): Promise<{ tracks: CareerTrack[]; activeId: string }>;
  updateCareerTrack(
    trackId: string,
    patch: UpdateCareerTrackPayload
  ): Promise<{ tracks: CareerTrack[]; activeId: string }>;
  deleteCareerTrack(
    trackId: string
  ): Promise<{ tracks: CareerTrack[]; activeId: string }>;
}
