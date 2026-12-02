export type ThemeId =
  | 'plum-rose'
  | 'obsidian-graphite'
  | 'midnight-indigo'
  | 'alabaster-plum'
  | 'paper-minimal';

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
  scriptsDir?: string;
  transcriptPath: string;
  scanRoots: string[];
  obsidianDailyDir: string;
  hideCareerBar: boolean;
  theme?: ThemeId;
  jellyfinUrl?: string;
  jellyfinApiKey?: string;
  jellyfinEnabled?: boolean;
  lowDiskThresholdGb?: number;
  devInactiveDays?: number;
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
  source?: string;
  status: ServiceStatus;
  cpuPercent: number;
  ramMb: number;
  pid: number | null;
  uptimeSeconds: number;
  logs: string[];
}

export interface DetectedServiceItem {
  id: string;
  name: string;
  processName: string;
  port: number;
  pid: number;
  ramMb: number;
  cpuPercent: number;
  url: string | null;
  cmdline: string;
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

export type ProjectEnvironment = 'development' | 'ai-dev' | 'mcps';

export type TechStackTag =
  | 'Python'
  | 'React'
  | 'Node/TS'
  | 'MCP'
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
  cpuPercent?: number;
  subprocessCount?: number;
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

export interface ProjectContextResponse {
  ok: boolean;
  projectId: string;
  projectName: string;
  markdown: string;
  charCount: number;
}

export interface GitCheckpointResponse {
  ok: boolean;
  created: boolean;
  label: string | null;
  message: string;
}

export interface LocalConfigSummary {
  scanRootsCount: number;
  extraServicesCount: number;
  extraMcpServersCount: number;
  agentPatternsCount: number;
  mcpClientConfigPathsCount: number;
}

export interface LocalConfigStatus {
  exists: boolean;
  path: string;
  examplePath: string;
  modifiedAt: string | null;
  mtime: number;
  overrides: Record<string, unknown>;
  summary: LocalConfigSummary;
}

export interface LocalConfigReloadResult extends LocalConfigStatus {
  projectsCount?: number;
  mcpServersCount?: number;
}

export interface DesktopIntegrationStatus {
  supported: boolean;
  platform: string;
  hasNativeExe: boolean;
  exePath: string;
  iconPath: string;
  desktopShortcutExists: boolean;
  desktopShortcutPath: string;
  startMenuShortcutExists: boolean;
  startMenuShortcutPath: string;
  startupEnabled: boolean;
  startupMethod: 'startup-folder' | 'registry' | 'none' | string;
  startupPath: string;
}

export interface DesktopIntegrationActionResult {
  ok: boolean;
  message: string;
  status: DesktopIntegrationStatus;
}

export interface StopDetectedServiceResult extends ActionResult {
  detectedServices?: DetectedServiceItem[];
}

export interface ServiceLogsResponse {
  serviceId: string;
  status: ServiceStatus | string;
  lines: string[];
}

export type StorageTier = 'media_caches' | 'safe_temps' | 'dev_artifacts';

export interface StorageDiskInfo {
  drive: string;
  totalGb: number;
  usedGb: number;
  freeGb: number;
  usedPercent: number;
  thresholdGb: number;
}

export interface JellyfinStatus {
  enabled: boolean;
  configured: boolean;
  online: boolean;
  serverName: string | null;
  version: string | null;
  activeStreams: number;
  activeTranscodes: number;
  error: string | null;
}

export interface StorageTargetItem {
  id: string;
  label: string;
  path: string;
  tier: StorageTier;
  level: 1 | 2;
  exists: boolean;
  enabled: boolean;
  custom: boolean;
  bytes: number;
  sizeMb: number;
  fileCount: number;
  appLock: string | null;
  lockedReason: string | null;
}

export interface StorageScanState {
  disk: StorageDiskInfo;
  lowDiskAlert: boolean;
  reclaimableBytes: number;
  reclaimableMb: number;
  reclaimableGb: number;
  reclaimableMbByCategory: Record<StorageTier, number>;
  devInactiveDays: number;
  runningMediaApps: string[];
  jellyfin: JellyfinStatus;
  targets: StorageTargetItem[];
  scannedAt: string;
}

export interface StorageCleanTargetResult {
  id: string;
  label: string;
  tier: StorageTier;
  freedBytes: number;
  deletedCount: number;
  skippedCount: number;
  skipped: string | null;
  detail: string | null;
}

export interface StorageCleanPayload {
  categories?: StorageTier[];
  targetIds?: string[];
  confirmDevArtifacts?: boolean;
  includeJellyfin?: boolean;
}

export interface StorageCleanResponse {
  ok: boolean;
  freedBytes: number;
  freedMb: number;
  deletedCount: number;
  skippedCount: number;
  results: StorageCleanTargetResult[];
  jellyfin: {
    ok: boolean;
    triggeredTasks?: string[];
    skipped?: string | null;
    detail?: string;
    activeTranscodes?: number;
  } | null;
  storage: StorageScanState;
}

export interface NodeDeckSnapshot {
  telemetry: LocalTelemetry;
  services: ServiceItem[];
  detectedServices?: DetectedServiceItem[];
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
  storage?: StorageScanState;
  lowDiskAlert?: boolean;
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
  | 'storage_updated'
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
  stopDetectedService(pid: number): Promise<StopDetectedServiceResult>;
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
  setAgentsLockOverride(overrideCount: number | null): Promise<AgentOrchestrationState>;
  rescanProjects(): Promise<ProjectEntry[]>;
  runProjectAction(
    projectId: string,
    action: ProjectActionType
  ): Promise<ActionResult>;
  getProjectContext(projectId: string): Promise<ProjectContextResponse>;
  createProjectCheckpoint(projectId: string): Promise<GitCheckpointResponse>;
  triggerSelfUpdate(): Promise<ActionResult>;
  getLocalConfig(): Promise<LocalConfigStatus>;
  initLocalConfig(): Promise<LocalConfigStatus>;
  reloadLocalConfig(): Promise<LocalConfigReloadResult>;
  getDesktopIntegration(): Promise<DesktopIntegrationStatus>;
  setWindowsStartup(enabled: boolean): Promise<DesktopIntegrationActionResult>;
  installDesktopShortcuts(
    includeStartup?: boolean
  ): Promise<DesktopIntegrationActionResult>;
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
  scanStorage(): Promise<StorageScanState>;
  cleanStorage(payload: StorageCleanPayload): Promise<StorageCleanResponse>;
  addStorageTarget(
    label: string,
    path: string,
    tier: StorageTier
  ): Promise<StorageScanState>;
  toggleStorageTarget(
    targetId: string,
    enabled?: boolean
  ): Promise<StorageScanState>;
  deleteStorageTarget(targetId: string): Promise<StorageScanState>;
}
