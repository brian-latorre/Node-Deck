import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import type {
  ConnectionState,
  IdeaNote,
  INodeDeckAdapter,
  McpProfileId,
  NavTabId,
  NodeDeckSnapshot,
  PendingApproval,
  ProjectActionType,
  RegisterScriptPayload,
  ThemeMode,
  ToastMessage,
  WsEventEnvelope,
} from './types/nodedeck';
import {
  canProbeLocalhostSafely,
  createInitialConnectionState,
  LocalBackendAdapter,
  MockDataAdapter,
  probeLocalBackendHealth,
} from './services/dataAdapter';
import { invokeWindowAction, type WindowAction } from './services/windowBridge';
import { safeGetStorage, safeSetStorage } from './utils/storage';
import { WindowTitleBar } from './components/layout/WindowTitleBar';
import { TopNavBar } from './components/layout/TopNavBar';
import { ToastStack } from './components/layout/ToastStack';
import { ApprovalBanner } from './components/layout/ApprovalBanner';
import { CareerRadarStrip } from './modules/career/CareerRadarStrip';
import { ControlTab } from './modules/control/ControlTab';
import { ProjectsTab } from './modules/projects/ProjectsTab';
import { AgentsTab } from './modules/agents/AgentsTab';
import { IdeasTab } from './modules/ideas/IdeasTab';

const THEME_STORAGE_KEY = 'nodedeck.theme';

function loadInitialTheme(): ThemeMode {
  const saved = safeGetStorage(THEME_STORAGE_KEY);
  return saved === 'light' ? 'light' : 'dark';
}

export default function App() {
  const mockAdapterRef = useRef<MockDataAdapter>(new MockDataAdapter());
  const [adapter, setAdapter] = useState<INodeDeckAdapter>(
    mockAdapterRef.current
  );
  const [connection, setConnection] = useState<ConnectionState>(
    createInitialConnectionState
  );
  const [snapshot, setSnapshot] = useState<NodeDeckSnapshot | null>(null);
  const [activeTab, setActiveTab] = useState<NavTabId>('control');
  const [theme, setTheme] = useState<ThemeMode>(loadInitialTheme);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<PendingApproval[]>([]);
  const [isSimulatingAgents, setIsSimulatingAgents] = useState(false);
  const stopSimulationRef = useRef<(() => void) | null>(null);

  const pushToast = useCallback(
    (tone: ToastMessage['tone'], message: string) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-1), { id, tone, message }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 3600);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  // Sync dark/light class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    safeSetStorage(THEME_STORAGE_KEY, theme);
  }, [theme]);

  // Initial load: detect local backend only when safe, otherwise run MockDataAdapter seamlessly
  useEffect(() => {
    let active = true;

    async function bootstrap() {
      let chosenAdapter: INodeDeckAdapter = mockAdapterRef.current;
      let isLocal = false;

      if (canProbeLocalhostSafely()) {
        const reachable = await probeLocalBackendHealth(800);
        if (reachable) {
          chosenAdapter = new LocalBackendAdapter(
            undefined,
            undefined,
            mockAdapterRef.current
          );
          isLocal = true;
        }
      }

      try {
        const data = await chosenAdapter.getInitialSnapshot();
        if (!active) return;
        setAdapter(chosenAdapter);
        setSnapshot(data);
        setConnection((prev) => ({
          ...prev,
          mode: isLocal ? 'local' : 'mock',
          connected: isLocal,
          lastCheckedAt: new Date().toLocaleTimeString('es-PE', {
            hour: '2-digit',
            minute: '2-digit',
          }),
        }));
      } catch {
        const fallbackData = await mockAdapterRef.current.getInitialSnapshot();
        if (!active) return;
        setAdapter(mockAdapterRef.current);
        setSnapshot(fallbackData);
      }
    }

    bootstrap();

    return () => {
      active = false;
      stopSimulationRef.current?.();
    };
  }, []);

  // Subscribe to live WebSocket deltas when connected to LocalBackendAdapter
  useEffect(() => {
    if (!adapter.subscribeEvents) return;

    const handleEvent = (envelope: WsEventEnvelope) => {
      const { type, payload } = envelope;
      if (type === 'snapshot' && payload.telemetry) {
        setSnapshot(payload as NodeDeckSnapshot);
        setPendingApprovals(payload.pendingApprovals ?? []);
        return;
      }
      if (type === 'service_updated' && payload.services) {
        setSnapshot((prev) =>
          prev ? { ...prev, services: payload.services ?? prev.services } : prev
        );
      } else if (type === 'mcp_updated' && payload.mcpServers) {
        setSnapshot((prev) =>
          prev
            ? { ...prev, mcpServers: payload.mcpServers ?? prev.mcpServers }
            : prev
        );
      } else if (type === 'idea_added' && payload.ideas) {
        setSnapshot((prev) =>
          prev ? { ...prev, ideas: payload.ideas ?? prev.ideas } : prev
        );
      } else if (type === 'career_updated' && payload.careerTracks) {
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                careerTracks: payload.careerTracks ?? prev.careerTracks,
                activeCareerTrackId:
                  payload.activeCareerTrackId ?? prev.activeCareerTrackId,
              }
            : prev
        );
      } else if (type === 'idle_guard_updated' && payload.idleGuard) {
        setSnapshot((prev) =>
          prev
            ? { ...prev, idleGuard: payload.idleGuard ?? prev.idleGuard }
            : prev
        );
      } else if (type === 'agent_tick' && payload.agents) {
        setSnapshot((prev) =>
          prev ? { ...prev, agents: payload.agents ?? prev.agents } : prev
        );
      } else if (type === 'approval_requested' && payload.approval) {
        const nextApproval = payload.approval;
        setPendingApprovals((prev) => [
          nextApproval,
          ...prev.filter((item) => item.id !== nextApproval.id),
        ]);
      } else if (type === 'approval_resolved' && payload.id) {
        setPendingApprovals((prev) =>
          prev.filter((item) => item.id !== payload.id)
        );
      }
    };

    return adapter.subscribeEvents(handleEvent);
  }, [adapter]);

  const handleResolveApproval = useCallback(
    async (approvalId: string, approved: boolean) => {
      const res = await adapter.resolveApproval(approvalId, approved);
      setPendingApprovals((prev) =>
        prev.filter((item) => item.id !== approvalId)
      );
      pushToast(approved ? 'success' : 'warn', res.message);
    },
    [adapter, pushToast]
  );

  const handleReconnect = useCallback(async () => {
    setConnection((prev) => ({ ...prev, checking: true }));
    const reachable = await probeLocalBackendHealth(1200);
    const checkedAt = new Date().toLocaleTimeString('es-PE', {
      hour: '2-digit',
      minute: '2-digit',
    });

    if (reachable) {
      const localAdapter = new LocalBackendAdapter(
        undefined,
        undefined,
        mockAdapterRef.current
      );
      try {
        const fresh = await localAdapter.getInitialSnapshot();
        setAdapter(localAdapter);
        setSnapshot(fresh);
        setConnection((prev) => ({
          ...prev,
          mode: 'local',
          connected: true,
          checking: false,
          lastCheckedAt: checkedAt,
        }));
        pushToast('success', 'Conectado al backend local en 127.0.0.1:8765.');
        return;
      } catch {
        // Fall back cleanly to mock mode
      }
    }

    setAdapter(mockAdapterRef.current);
    setConnection((prev) => ({
      ...prev,
      mode: 'mock',
      connected: false,
      checking: false,
      lastCheckedAt: checkedAt,
    }));
    pushToast(
      'info',
      '127.0.0.1:8765 no responde. Activo en Mock Mode local.'
    );
  }, [pushToast]);

  const handleToggleIdleGuard = useCallback(async () => {
    const next = await adapter.toggleIdleGuard();
    setSnapshot((prev) => (prev ? { ...prev, idleGuard: next } : prev));
    pushToast(
      next.armed ? 'warn' : 'info',
      next.armed
        ? `Guardia armada: apagará tras ${next.timeoutSeconds}s sin actividad.`
        : 'Guardia de inactividad desactivada.'
    );
  }, [adapter, pushToast]);

  const handleWindowAction = useCallback(
    async (action: WindowAction) => {
      const result = await invokeWindowAction(action);
      pushToast('info', result.message);
    },
    [pushToast]
  );

  const handleControlService = useCallback(
    async (serviceId: string, action: 'start' | 'stop' | 'restart') => {
      const updated = await adapter.controlService(serviceId, action);
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              services: prev.services.map((s) =>
                s.id === updated.id ? updated : s
              ),
            }
          : prev
      );
      const verb =
        action === 'start'
          ? 'iniciado'
          : action === 'stop'
            ? 'detenido'
            : 'reiniciado';
      pushToast('success', `${updated.name} ${verb}.`);
    },
    [adapter, pushToast]
  );

  const handleRegisterScript = useCallback(
    async (payload: RegisterScriptPayload) => {
      const created = await adapter.registerScript(payload);
      setSnapshot((prev) =>
        prev ? { ...prev, services: [created, ...prev.services] } : prev
      );
      pushToast(
        'success',
        `${created.name} agregado al panel y al manifiesto.`
      );
    },
    [adapter, pushToast]
  );

  const handleToggleMcpServer = useCallback(
    async (serverId: string) => {
      const servers = await adapter.toggleMcpServer(serverId);
      setSnapshot((prev) => (prev ? { ...prev, mcpServers: servers } : prev));
    },
    [adapter]
  );

  const handleApplyMcpProfile = useCallback(
    async (profileId: McpProfileId) => {
      const servers = await adapter.applyMcpProfile(profileId);
      setSnapshot((prev) => (prev ? { ...prev, mcpServers: servers } : prev));
      const label =
        snapshot?.mcpProfiles.find((p) => p.id === profileId)?.label ??
        profileId;
      pushToast('info', `Perfil MCP "${label}" aplicado.`);
    },
    [adapter, snapshot?.mcpProfiles, pushToast]
  );

  const handleSafeRestartClient = useCallback(async () => {
    const result = await adapter.safeRestartClient();
    pushToast(result.ok ? 'success' : 'warn', result.message);
  }, [adapter, pushToast]);

  const handleToggleSimulatedLock = useCallback(async () => {
    const currentCount = snapshot?.agents.activeAgentsCount ?? 0;
    const nextAgents = await adapter.setSimulatedActiveAgents(
      currentCount > 0 ? 0 : 1
    );
    setSnapshot((prev) => (prev ? { ...prev, agents: nextAgents } : prev));
    pushToast(
      'info',
      nextAgents.activeAgentsCount > 0
        ? 'Agente simulado activo: reinicio MCP bloqueado.'
        : 'Agentes simulados detenidos: reinicio MCP liberado.'
    );
  }, [adapter, snapshot?.agents.activeAgentsCount, pushToast]);

  const handleProjectAction = useCallback(
    async (projectId: string, action: ProjectActionType) => {
      const result = await adapter.runProjectAction(projectId, action);
      if (action === 'run-dev') {
        const refreshed = await adapter.getInitialSnapshot();
        setSnapshot((prev) =>
          prev ? { ...prev, projects: refreshed.projects } : prev
        );
      }
      pushToast(result.ok ? 'success' : 'error', result.message);
    },
    [adapter, pushToast]
  );

  const handleSimulateAgents = useCallback(() => {
    stopSimulationRef.current?.();
    setIsSimulatingAgents(true);
    pushToast('info', 'Simulación multiagente iniciada.');

    const cancel = adapter.triggerAgentSimulation((nextAgents) => {
      setSnapshot((prev) => (prev ? { ...prev, agents: nextAgents } : prev));
      if (nextAgents.status === 'completed') {
        setIsSimulatingAgents(false);
        pushToast('success', 'Sesión de agentes completada.');
      }
    });
    stopSimulationRef.current = cancel;
  }, [adapter, pushToast]);

  const handleAddIdea = useCallback(
    async (text: string, source: 'text' | 'voice'): Promise<IdeaNote> => {
      const created = await adapter.addIdea(text, source);
      setSnapshot((prev) =>
        prev ? { ...prev, ideas: [created, ...prev.ideas] } : prev
      );
      pushToast('success', `Guardado en ideas/${created.targetFile}.`);
      return created;
    },
    [adapter, pushToast]
  );

  const handleDeleteIdea = useCallback(
    async (ideaId: string) => {
      const remaining = await adapter.deleteIdea(ideaId);
      setSnapshot((prev) => (prev ? { ...prev, ideas: remaining } : prev));
      pushToast('info', 'Idea eliminada.');
    },
    [adapter, pushToast]
  );

  const handleBatchTriage = useCallback(async () => {
    const result = await adapter.batchTriageInbox();
    setSnapshot((prev) =>
      prev ? { ...prev, ideas: result.updatedIdeas } : prev
    );
    pushToast(
      'success',
      `${result.movedCount} notas clasificadas desde inbox.md.`
    );
  }, [adapter, pushToast]);

  const handleSelectCareerTrack = useCallback(
    async (trackId: string) => {
      const activeId = await adapter.selectCareerTrack(trackId);
      setSnapshot((prev) =>
        prev ? { ...prev, activeCareerTrackId: activeId } : prev
      );
    },
    [adapter]
  );

  const handleAdvanceCareerStep = useCallback(
    async (trackId: string) => {
      const tracks = await adapter.advanceCareerStep(trackId);
      setSnapshot((prev) => (prev ? { ...prev, careerTracks: tracks } : prev));
      pushToast('success', 'Avance registrado en la ruta activa.');
    },
    [adapter, pushToast]
  );

  const handleAddCareerTrack = useCallback(
    async (name: string, firstMilestone: string, totalSteps: number) => {
      const res = await adapter.addCareerTrack(name, firstMilestone, totalSteps);
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              careerTracks: res.tracks,
              activeCareerTrackId: res.activeId,
            }
          : prev
      );
      pushToast('success', `Ruta "${name}" creada.`);
    },
    [adapter, pushToast]
  );

  const runningServicesCount = useMemo(
    () => snapshot?.services.filter((s) => s.status === 'RUNNING').length ?? 0,
    [snapshot?.services]
  );

  const inboxIdeasCount = useMemo(
    () => snapshot?.ideas.filter((n) => n.targetFile === 'inbox.md').length ?? 0,
    [snapshot?.ideas]
  );

  return (
    <div className="w-screen h-screen overflow-hidden flex flex-col bg-[var(--nd-bg)] text-[var(--nd-fg)] select-none">
      {/* Pinned Top Window Chrome */}
      <WindowTitleBar
        connection={connection}
        idleGuard={snapshot?.idleGuard ?? { armed: false, timeoutSeconds: 60 }}
        theme={theme}
        onReconnect={handleReconnect}
        onToggleIdleGuard={handleToggleIdleGuard}
        onToggleTheme={() =>
          setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))
        }
        onWindowAction={handleWindowAction}
      />

      {/* Pinned Career & Tech Radar Strip */}
      {snapshot && (
        <CareerRadarStrip
          tracks={snapshot.careerTracks}
          activeTrackId={snapshot.activeCareerTrackId}
          onSelectTrack={handleSelectCareerTrack}
          onAdvanceStep={handleAdvanceCareerStep}
          onAddTrack={handleAddCareerTrack}
        />
      )}

      {/* Pinned Segmented Navigation Bar */}
      <TopNavBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        runningServicesCount={runningServicesCount}
        activeAgentsCount={snapshot?.agents.activeAgentsCount ?? 0}
        inboxIdeasCount={inboxIdeasCount}
      />

      {/* Level 2 Pending Approval Banner (visible only when an agent awaits confirmation) */}
      <ApprovalBanner
        approvals={pendingApprovals}
        onResolve={handleResolveApproval}
      />

      {/* Scrollable Main Content Pane */}
      <main className="flex-1 overflow-y-auto overflow-x-hidden nd-scroll px-4 sm:px-5 py-4">
        {!snapshot ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 animate-pulse">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="h-36 rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)]"
              />
            ))}
          </div>
        ) : (
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          >
            {activeTab === 'control' && (
              <ControlTab
                telemetry={snapshot.telemetry}
                services={snapshot.services}
                mcpServers={snapshot.mcpServers}
                mcpProfiles={snapshot.mcpProfiles}
                activeAgentsCount={snapshot.agents.activeAgentsCount}
                connectionMode={connection.mode}
                onControlService={handleControlService}
                onRegisterScript={handleRegisterScript}
                onToggleMcpServer={handleToggleMcpServer}
                onApplyMcpProfile={handleApplyMcpProfile}
                onSafeRestartClient={handleSafeRestartClient}
                onToggleSimulatedLock={handleToggleSimulatedLock}
              />
            )}

            {activeTab === 'projects' && (
              <ProjectsTab
                projects={snapshot.projects}
                onProjectAction={handleProjectAction}
              />
            )}

            {activeTab === 'agents' && (
              <AgentsTab
                agents={snapshot.agents}
                connectionMode={connection.mode}
                isSimulating={isSimulatingAgents}
                onSimulateRun={handleSimulateAgents}
              />
            )}

            {activeTab === 'ideas' && (
              <IdeasTab
                ideas={snapshot.ideas}
                onAddIdea={handleAddIdea}
                onDeleteIdea={handleDeleteIdea}
                onBatchTriage={handleBatchTriage}
                onNotify={pushToast}
              />
            )}
          </motion.div>
        )}
      </main>

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
