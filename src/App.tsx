import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import type {
  ConnectionState,
  IdeaNote,
  INodeDeckAdapter,
  McpProfileId,
  NavTabId,
  NodeDeckSnapshot,
  PathValidationItem,
  PendingApproval,
  ProjectActionType,
  RegisterScriptPayload,
  RuntimeSettings,
  ThemeMode,
  ToastMessage,
  UpdateCareerTrackPayload,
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
import { SettingsDrawer } from './components/layout/SettingsDrawer';
import { TabErrorBoundary } from './components/layout/TabErrorBoundary';
import { CareerRadarStrip } from './modules/career/CareerRadarStrip';
import { ControlTab } from './modules/control/ControlTab';
import { ProjectsTab } from './modules/projects/ProjectsTab';
import { AgentsTab } from './modules/agents/AgentsTab';
import { IdeasTab } from './modules/ideas/IdeasTab';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { isInboxIdea } from './utils/ideaRouter';

const THEME_STORAGE_KEY = 'nodedeck.theme';

const FALLBACK_SETTINGS: RuntimeSettings = {
  mcpDirectory: 'C:\\Dev\\Tools\\mcps',
  mcpSwitchScript: 'C:\\Dev\\Tools\\Scripts\\mcp_switch.py',
  mcpClientConfigPath: '',
  transcriptPath: '',
  scanRoots: [
    'C:\\Dev\\Development',
    'C:\\Dev\\Desarrollo con Inteligencia Artificial',
  ],
  obsidianDailyDir: '',
  hideCareerBar: false,
};

function loadInitialTheme(): ThemeMode {
  const saved = safeGetStorage(THEME_STORAGE_KEY);
  return saved === 'light' ? 'light' : 'dark';
}

function formatErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim();
  }
  return fallback;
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<PendingApproval[]>([]);
  const [isSimulatingAgents, setIsSimulatingAgents] = useState(false);
  const [ideaFocusSignal, setIdeaFocusSignal] = useState(0);
  const stopSimulationRef = useRef<(() => void) | null>(null);

  const handleFocusIdeasCapture = useCallback(() => {
    setIdeaFocusSignal((prev) => prev + 1);
  }, []);

  useKeyboardShortcuts({
    onSelectTab: setActiveTab,
    onFocusIdeasCapture: handleFocusIdeasCapture,
  });

  const pushToast = useCallback(
    (
      tone: ToastMessage['tone'],
      message: string,
      options?: {
        actor?: 'agent' | 'user';
        action?: string;
        undoable?: boolean;
        undoPayload?: Record<string, unknown>;
        durationMs?: number;
      }
    ) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const nextToast: ToastMessage = {
        id,
        tone,
        message,
        actor: options?.actor,
        action: options?.action,
        undoable: options?.undoable,
        undoPayload: options?.undoPayload,
      };
      setToasts((prev) => [...prev.slice(-2), nextToast]);
      const ttl = options?.durationMs ?? (options?.undoable ? 6500 : 3800);
      setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, ttl);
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

  // Initial load: detect local backend safely, otherwise run MockDataAdapter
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
        setPendingApprovals(data.pendingApprovals ?? []);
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
        setPendingApprovals(fallbackData.pendingApprovals ?? []);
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
      } else if (type === 'telemetry_updated' && payload.telemetry) {
        setSnapshot((prev) =>
          prev
            ? { ...prev, telemetry: payload.telemetry ?? prev.telemetry }
            : prev
        );
      } else if (type === 'mcp_updated') {
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                mcpServers: payload.mcpServers ?? prev.mcpServers,
                mcpProfiles: payload.mcpProfiles ?? prev.mcpProfiles,
              }
            : prev
        );
      } else if (type === 'settings_updated' && payload.settings) {
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                settings: payload.settings,
                hideCareerBar:
                  payload.hideCareerBar ??
                  payload.settings?.hideCareerBar ??
                  prev.hideCareerBar,
              }
            : prev
        );
      } else if (type === 'idea_added') {
        setSnapshot((prev) => {
          if (!prev) return prev;
          if (payload.ideas) {
            return { ...prev, ideas: payload.ideas };
          }
          if (payload.idea) {
            const added = payload.idea;
            return {
              ...prev,
              ideas: [added, ...prev.ideas.filter((n) => n.id !== added.id)],
            };
          }
          return prev;
        });
      } else if (type === 'idea_deleted') {
        setSnapshot((prev) => {
          if (!prev) return prev;
          if (payload.ideas) {
            return { ...prev, ideas: payload.ideas };
          }
          if (payload.ideaId) {
            return {
              ...prev,
              ideas: prev.ideas.filter((n) => n.id !== payload.ideaId),
            };
          }
          return prev;
        });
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
      } else if (type === 'approval_resolved') {
        const resolvedId = payload.approvalId ?? payload.id;
        if (resolvedId) {
          setPendingApprovals((prev) =>
            prev.filter((item) => item.id !== resolvedId)
          );
        }
        if (payload.status === 'expired') {
          pushToast('warn', 'Solicitud expirada.');
        }
      } else if (type === 'agent_action_toast' && payload.summary) {
        const actor = payload.actor === 'agent' ? 'agent' : 'user';
        if (actor === 'agent' || payload.undoable) {
          pushToast('info', payload.summary, {
            actor,
            action: payload.action,
            undoable: Boolean(payload.undoable && payload.undoPayload),
            undoPayload: payload.undoPayload,
            durationMs: 6500,
          });
        }
      }
    };

    const handleConnectionChange = (isConnected: boolean) => {
      setConnection((prev) => ({
        ...prev,
        connected: isConnected,
        lastCheckedAt: new Date().toLocaleTimeString('es-PE', {
          hour: '2-digit',
          minute: '2-digit',
        }),
      }));
    };

    return adapter.subscribeEvents(handleEvent, handleConnectionChange);
  }, [adapter, pushToast]);

  const handleSaveSettings = useCallback(
    async (patch: Partial<RuntimeSettings>) => {
      try {
        const updated = await adapter.updateSettings(patch);
        const refreshed = await adapter.getInitialSnapshot();
        setSnapshot({
          ...refreshed,
          settings: updated,
          hideCareerBar: updated.hideCareerBar,
        });
        pushToast('success', 'Ajustes guardados.');
      } catch (err) {
        pushToast(
          'error',
          formatErrorMessage(err, 'No se pudieron guardar los ajustes.')
        );
      }
    },
    [adapter, pushToast]
  );

  const handleValidateSettings = useCallback(
    async (
      candidate: Partial<RuntimeSettings>
    ): Promise<PathValidationItem[]> => {
      try {
        return await adapter.validateSettingsPaths(candidate);
      } catch (err) {
        pushToast(
          'error',
          formatErrorMessage(err, 'Error al validar rutas.')
        );
        return [];
      }
    },
    [adapter, pushToast]
  );

  const handleHideCareerBar = useCallback(async () => {
    await handleSaveSettings({ hideCareerBar: true });
  }, [handleSaveSettings]);

  const handleResolveApproval = useCallback(
    async (approvalId: string, approved: boolean) => {
      try {
        const res = await adapter.resolveApproval(approvalId, approved);
        setPendingApprovals((prev) =>
          prev.filter((item) => item.id !== approvalId)
        );
        pushToast(approved ? 'success' : 'warn', res.message);
      } catch (err) {
        pushToast(
          'error',
          formatErrorMessage(err, 'Error al resolver solicitud.')
        );
      }
    },
    [adapter, pushToast]
  );

  const handleExpireApproval = useCallback(
    (approvalId: string) => {
      setPendingApprovals((prev) =>
        prev.filter((item) => item.id !== approvalId)
      );
      pushToast('warn', 'Expirada.');
    },
    [pushToast]
  );

  const handleUndoToast = useCallback(
    async (toast: ToastMessage) => {
      if (!toast.undoPayload) return;
      try {
        const res = await adapter.executeUndo(toast.undoPayload);
        dismissToast(toast.id);
        pushToast(res.ok ? 'success' : 'warn', res.message);
      } catch (err) {
        pushToast(
          'error',
          formatErrorMessage(err, 'No se pudo revertir.')
        );
      }
    },
    [adapter, dismissToast, pushToast]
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
        setPendingApprovals(fresh.pendingApprovals ?? []);
        setConnection((prev) => ({
          ...prev,
          mode: 'local',
          connected: true,
          checking: false,
          lastCheckedAt: checkedAt,
        }));
        pushToast('success', 'Conectado a 127.0.0.1:8765.');
        return;
      } catch (err) {
        pushToast(
          'error',
          formatErrorMessage(err, 'Error cargando estado local.')
        );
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
    pushToast('info', 'Backend local inactivo. Modo Mock activo.');
  }, [pushToast]);

  const handleToggleIdleGuard = useCallback(async () => {
    try {
      const next = await adapter.toggleIdleGuard();
      setSnapshot((prev) => (prev ? { ...prev, idleGuard: next } : prev));
      pushToast(
        next.armed ? 'warn' : 'info',
        next.armed ? `Guardia armada (${next.timeoutSeconds}s).` : 'Guardia inactiva.'
      );
    } catch (err) {
      pushToast('error', formatErrorMessage(err, 'Error en guardia.'));
    }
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
      try {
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
      } catch (err) {
        pushToast('error', formatErrorMessage(err, 'Error en servicio.'));
      }
    },
    [adapter, pushToast]
  );

  const handleFetchServiceLogs = useCallback(
    async (serviceId: string, lines = 80) => {
      return adapter.getServiceLogs(serviceId, lines);
    },
    [adapter]
  );

  const handleRegisterScript = useCallback(
    async (payload: RegisterScriptPayload) => {
      try {
        const created = await adapter.registerScript(payload);
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                services: [
                  created,
                  ...prev.services.filter((s) => s.id !== created.id),
                ],
              }
            : prev
        );
        pushToast('success', `${created.name} registrado.`);
      } catch (err) {
        pushToast('error', formatErrorMessage(err, 'Error al registrar.'));
        throw err;
      }
    },
    [adapter, pushToast]
  );

  const handleToggleMcpServer = useCallback(
    async (serverId: string) => {
      try {
        const servers = await adapter.toggleMcpServer(serverId);
        setSnapshot((prev) => (prev ? { ...prev, mcpServers: servers } : prev));
      } catch (err) {
        pushToast('error', formatErrorMessage(err, 'Error MCP.'));
      }
    },
    [adapter, pushToast]
  );

  const handleApplyMcpProfile = useCallback(
    async (profileId: McpProfileId) => {
      try {
        const servers = await adapter.applyMcpProfile(profileId);
        setSnapshot((prev) => (prev ? { ...prev, mcpServers: servers } : prev));
        const label =
          snapshot?.mcpProfiles.find((p) => p.id === profileId)?.label ??
          profileId;
        pushToast('info', `Perfil "${label}" aplicado.`);
      } catch (err) {
        pushToast('error', formatErrorMessage(err, 'Error al aplicar perfil.'));
      }
    },
    [adapter, snapshot?.mcpProfiles, pushToast]
  );

  const handleRescanMcp = useCallback(async () => {
    try {
      const status = await adapter.rescanMcp();
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              mcpServers: status.servers,
              mcpProfiles: status.profiles,
            }
          : prev
      );
      pushToast('info', `${status.servers.length} servidores MCP detectados.`);
    } catch (err) {
      pushToast('error', formatErrorMessage(err, 'Error al reescanear MCP.'));
    }
  }, [adapter, pushToast]);

  const handleCreateMcpProfile = useCallback(
    async (label: string, serverIds: string[]) => {
      try {
        const profiles = await adapter.createMcpProfile(label, '', serverIds);
        setSnapshot((prev) => (prev ? { ...prev, mcpProfiles: profiles } : prev));
        pushToast('success', `Perfil "${label}" creado.`);
      } catch (err) {
        pushToast('error', formatErrorMessage(err, 'Error al crear perfil.'));
      }
    },
    [adapter, pushToast]
  );

  const handleDeleteMcpProfile = useCallback(
    async (profileId: string) => {
      try {
        const profiles = await adapter.deleteMcpProfile(profileId);
        setSnapshot((prev) => (prev ? { ...prev, mcpProfiles: profiles } : prev));
        pushToast('info', 'Perfil eliminado.');
      } catch (err) {
        pushToast('error', formatErrorMessage(err, 'Error al eliminar perfil.'));
      }
    },
    [adapter, pushToast]
  );

  const handleSafeRestartClient = useCallback(async () => {
    try {
      const result = await adapter.safeRestartClient();
      pushToast(result.ok ? 'success' : 'warn', result.message);
    } catch (err) {
      pushToast('error', formatErrorMessage(err, 'Error al reiniciar cliente.'));
    }
  }, [adapter, pushToast]);

  const handleToggleSimulatedLock = useCallback(async () => {
    try {
      const currentCount = snapshot?.agents.activeAgentsCount ?? 0;
      const nextAgents = await adapter.setSimulatedActiveAgents(
        currentCount > 0 ? 0 : 1
      );
      setSnapshot((prev) => (prev ? { ...prev, agents: nextAgents } : prev));
    } catch (err) {
      pushToast('error', formatErrorMessage(err, 'Error en simulación.'));
    }
  }, [adapter, snapshot?.agents.activeAgentsCount, pushToast]);

  const handleProjectAction = useCallback(
    async (projectId: string, action: ProjectActionType) => {
      try {
        const result = await adapter.runProjectAction(projectId, action);
        if (action === 'run-dev') {
          const refreshed = await adapter.getInitialSnapshot();
          setSnapshot((prev) =>
            prev ? { ...prev, projects: refreshed.projects } : prev
          );
        }
        pushToast(result.ok ? 'success' : 'error', result.message);
      } catch (err) {
        pushToast('error', formatErrorMessage(err, 'Error en proyecto.'));
      }
    },
    [adapter, pushToast]
  );

  const handleSimulateAgents = useCallback(() => {
    stopSimulationRef.current?.();
    setIsSimulatingAgents(true);

    const cancel = adapter.triggerAgentSimulation((nextAgents) => {
      setSnapshot((prev) => (prev ? { ...prev, agents: nextAgents } : prev));
      if (nextAgents.status === 'completed') {
        setIsSimulatingAgents(false);
        pushToast('success', 'Simulación completada.');
      }
    });
    stopSimulationRef.current = cancel;
  }, [adapter, pushToast]);

  const handleAddIdea = useCallback(
    async (text: string, source: 'text' | 'voice'): Promise<IdeaNote> => {
      try {
        const created = await adapter.addIdea(text, source);
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                ideas: [
                  created,
                  ...prev.ideas.filter((n) => n.id !== created.id),
                ],
              }
            : prev
        );
        const tagSummary = created.tags.map((t) => `#${t}`).join(' ');
        pushToast('success', `Guardada (${tagSummary || 'inbox'}).`);
        return created;
      } catch (err) {
        pushToast('error', formatErrorMessage(err, 'Error al guardar idea.'));
        throw err;
      }
    },
    [adapter, pushToast]
  );

  const handleDeleteIdea = useCallback(
    async (ideaId: string) => {
      try {
        const remaining = await adapter.deleteIdea(ideaId);
        setSnapshot((prev) => (prev ? { ...prev, ideas: remaining } : prev));
      } catch (err) {
        pushToast('error', formatErrorMessage(err, 'Error al eliminar idea.'));
      }
    },
    [adapter, pushToast]
  );

  const handleBatchTriage = useCallback(async () => {
    try {
      const result = await adapter.batchTriageInbox();
      setSnapshot((prev) =>
        prev ? { ...prev, ideas: result.updatedIdeas } : prev
      );
      pushToast('success', `${result.movedCount} notas clasificadas.`);
    } catch (err) {
      pushToast('error', formatErrorMessage(err, 'Error al clasificar inbox.'));
    }
  }, [adapter, pushToast]);

  const handleSelectCareerTrack = useCallback(
    async (trackId: string) => {
      try {
        const activeId = await adapter.selectCareerTrack(trackId);
        setSnapshot((prev) =>
          prev ? { ...prev, activeCareerTrackId: activeId } : prev
        );
      } catch (err) {
        pushToast('error', formatErrorMessage(err, 'Error al seleccionar ruta.'));
      }
    },
    [adapter, pushToast]
  );

  const handleAdvanceCareerStep = useCallback(
    async (trackId: string) => {
      try {
        const tracks = await adapter.advanceCareerStep(trackId);
        setSnapshot((prev) =>
          prev ? { ...prev, careerTracks: tracks } : prev
        );
        pushToast('success', '+1 hito registrado.');
      } catch (err) {
        pushToast('error', formatErrorMessage(err, 'Error al avanzar hito.'));
      }
    },
    [adapter, pushToast]
  );

  const handleAddCareerTrack = useCallback(
    async (name: string, firstMilestone: string, totalSteps: number) => {
      try {
        const res = await adapter.addCareerTrack(
          name,
          firstMilestone,
          totalSteps
        );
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
      } catch (err) {
        pushToast('error', formatErrorMessage(err, 'Error al crear ruta.'));
      }
    },
    [adapter, pushToast]
  );

  const handleUpdateCareerTrack = useCallback(
    async (trackId: string, patch: UpdateCareerTrackPayload) => {
      try {
        const res = await adapter.updateCareerTrack(trackId, patch);
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                careerTracks: res.tracks,
                activeCareerTrackId: res.activeId,
              }
            : prev
        );
        pushToast('success', 'Ruta actualizada.');
      } catch (err) {
        pushToast('error', formatErrorMessage(err, 'Error al actualizar ruta.'));
      }
    },
    [adapter, pushToast]
  );

  const handleDeleteCareerTrack = useCallback(
    async (trackId: string) => {
      try {
        const res = await adapter.deleteCareerTrack(trackId);
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                careerTracks: res.tracks,
                activeCareerTrackId: res.activeId,
              }
            : prev
        );
        pushToast('info', 'Ruta eliminada.');
      } catch (err) {
        pushToast('error', formatErrorMessage(err, 'Error al eliminar ruta.'));
      }
    },
    [adapter, pushToast]
  );

  const runningServicesCount = useMemo(
    () => snapshot?.services.filter((s) => s.status === 'RUNNING').length ?? 0,
    [snapshot?.services]
  );

  const inboxIdeasCount = useMemo(
    () => snapshot?.ideas.filter(isInboxIdea).length ?? 0,
    [snapshot?.ideas]
  );

  const hideCareerBar = Boolean(
    snapshot?.hideCareerBar || snapshot?.settings?.hideCareerBar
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
        onOpenSettings={() => setSettingsOpen(true)}
        onWindowAction={handleWindowAction}
      />

      {/* Flexible Pinned Focus Strip (hidden when hideCareerBar=true) */}
      {!hideCareerBar &&
        (snapshot ? (
          <CareerRadarStrip
            tracks={snapshot.careerTracks}
            activeTrackId={snapshot.activeCareerTrackId}
            onSelectTrack={handleSelectCareerTrack}
            onAdvanceStep={handleAdvanceCareerStep}
            onAddTrack={handleAddCareerTrack}
            onUpdateTrack={handleUpdateCareerTrack}
            onDeleteTrack={handleDeleteCareerTrack}
            onHideBar={() => void handleHideCareerBar()}
          />
        ) : (
          <div
            aria-hidden="true"
            className="h-11 shrink-0 px-4 flex items-center justify-between gap-3 border-b border-[var(--nd-border)] bg-[var(--nd-bg)]"
          >
            <div className="flex items-center gap-3 animate-pulse">
              <div className="h-7 w-40 rounded-full bg-[var(--nd-surface)] border border-[var(--nd-border)]" />
              <div className="h-3 w-28 rounded-full bg-[var(--nd-surface-muted)]" />
            </div>
            <div className="flex items-center gap-2 animate-pulse">
              <div className="h-7 w-20 rounded-full bg-[var(--nd-surface)] border border-[var(--nd-border)]" />
            </div>
          </div>
        ))}

      {/* Pinned Segmented Navigation Bar */}
      <TopNavBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        runningServicesCount={runningServicesCount}
        activeAgentsCount={snapshot?.agents.activeAgentsCount ?? 0}
        inboxIdeasCount={inboxIdeasCount}
      />

      {/* Scrollable Main Content Pane */}
      <main className="flex-1 overflow-y-auto overflow-x-hidden nd-scroll px-4 sm:px-5 py-4">
        {!snapshot ? (
          <div className="space-y-4 animate-pulse" aria-label="Cargando panel">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="h-40 rounded-2xl border border-[var(--nd-border)] bg-[var(--nd-surface)]"
                />
              ))}
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-7 h-72 rounded-2xl border border-[var(--nd-border)] bg-[var(--nd-surface)]" />
              <div className="lg:col-span-5 h-72 rounded-2xl border border-[var(--nd-border)] bg-[var(--nd-surface)]" />
            </div>
          </div>
        ) : (
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          >
            {activeTab === 'control' && (
              <TabErrorBoundary moduleName="Control">
                <ControlTab
                  telemetry={snapshot.telemetry}
                  services={snapshot.services}
                  mcpServers={snapshot.mcpServers}
                  mcpProfiles={snapshot.mcpProfiles}
                  activeAgentsCount={snapshot.agents.activeAgentsCount}
                  connectionMode={connection.mode}
                  onControlService={handleControlService}
                  onFetchServiceLogs={handleFetchServiceLogs}
                  onRegisterScript={handleRegisterScript}
                  onToggleMcpServer={handleToggleMcpServer}
                  onApplyMcpProfile={handleApplyMcpProfile}
                  onRescanMcp={() => void handleRescanMcp()}
                  onCreateMcpProfile={(label, ids) =>
                    void handleCreateMcpProfile(label, ids)
                  }
                  onDeleteMcpProfile={(id) => void handleDeleteMcpProfile(id)}
                  onSafeRestartClient={handleSafeRestartClient}
                  onToggleSimulatedLock={handleToggleSimulatedLock}
                  onOpenSettings={() => setSettingsOpen(true)}
                />
              </TabErrorBoundary>
            )}

            {activeTab === 'projects' && (
              <TabErrorBoundary moduleName="Proyectos">
                <ProjectsTab
                  projects={snapshot.projects}
                  onProjectAction={handleProjectAction}
                />
              </TabErrorBoundary>
            )}

            {activeTab === 'agents' && (
              <TabErrorBoundary moduleName="Agentes">
                <AgentsTab
                  agents={snapshot.agents}
                  connectionMode={connection.mode}
                  isSimulating={isSimulatingAgents}
                  onSimulateRun={handleSimulateAgents}
                  onOpenSettings={() => setSettingsOpen(true)}
                />
              </TabErrorBoundary>
            )}

            {activeTab === 'ideas' && (
              <TabErrorBoundary moduleName="Ideas">
                <IdeasTab
                  ideas={snapshot.ideas}
                  projects={snapshot.projects}
                  focusRequestId={ideaFocusSignal}
                  onAddIdea={handleAddIdea}
                  onDeleteIdea={handleDeleteIdea}
                  onBatchTriage={handleBatchTriage}
                  onNotify={pushToast}
                />
              </TabErrorBoundary>
            )}
          </motion.div>
        )}
      </main>

      {/* Slide-over Runtime Settings Drawer */}
      <SettingsDrawer
        open={settingsOpen}
        settings={snapshot?.settings ?? FALLBACK_SETTINGS}
        onClose={() => setSettingsOpen(false)}
        onSave={handleSaveSettings}
        onValidate={handleValidateSettings}
      />

      {/* Compact Floating Level 2 Approval Overlay */}
      <ApprovalBanner
        approvals={pendingApprovals}
        onResolve={handleResolveApproval}
        onExpire={handleExpireApproval}
      />

      <ToastStack
        toasts={toasts}
        onDismiss={dismissToast}
        onUndo={handleUndoToast}
      />
    </div>
  );
}
