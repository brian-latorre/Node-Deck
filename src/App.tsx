import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import type {
  ConnectionState,
  DesktopIntegrationStatus,
  IdeaNote,
  INodeDeckAdapter,
  LocalConfigStatus,
  McpProfileId,
  NavTabId,
  NodeDeckSnapshot,
  PathValidationItem,
  PendingApproval,
  ProjectActionType,
  RegisterScriptPayload,
  RuntimeSettings,
  StorageCleanPayload,
  StorageTier,
  ThemeId,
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
import {
  applyThemeToDocument,
  isValidThemeId,
  loadSavedTheme,
  saveThemeLocally,
} from './services/theme';
import {
  getWindowMode,
  invokeWindowAction,
  syncWindowTheme,
  type WindowAction,
} from './services/windowBridge';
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
import { StorageGuardDrawer } from './modules/storage/StorageGuardDrawer';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { isInboxIdea } from './utils/ideaRouter';

const FALLBACK_SETTINGS: RuntimeSettings = {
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
  jellyfinEnabled: false,
  lowDiskThresholdGb: 20,
  devInactiveDays: 30,
};

function formatErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim();
  }
  return fallback;
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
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
  const [theme, setTheme] = useState<ThemeId>(loadSavedTheme);
  const [nativeFrame, setNativeFrame] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [localConfig, setLocalConfig] = useState<LocalConfigStatus | null>(null);
  const [desktopIntegration, setDesktopIntegration] =
    useState<DesktopIntegrationStatus | null>(null);
  const [storageDrawerOpen, setStorageDrawerOpen] = useState(false);
  const [storageCleaning, setStorageCleaning] = useState(false);
  const [storageScanning, setStorageScanning] = useState(false);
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

  // Apply semantic data-theme + .dark class, persist locally, and sync Windows 11 DWM title bar
  useEffect(() => {
    applyThemeToDocument(theme);
    saveThemeLocally(theme);
    syncWindowTheme(theme);
  }, [theme]);

  // Detect native Windows 11 OS frame (pywebview frameless=False) so duplicate window controls stay hidden
  useEffect(() => {
    let active = true;
    const detectWindowMode = async () => {
      const mode = await getWindowMode();
      if (active) {
        setNativeFrame(mode.nativeFrame);
        syncWindowTheme(theme);
      }
    };
    void detectWindowMode();
    const handlePyWebViewReady = () => {
      void detectWindowMode();
    };
    window.addEventListener('pywebviewready', handlePyWebViewReady);
    return () => {
      active = false;
      window.removeEventListener('pywebviewready', handlePyWebViewReady);
    };
  }, [theme]);

  // Refresh local-config and desktop integration status whenever Settings drawer opens
  useEffect(() => {
    if (!settingsOpen) return;
    let active = true;
    void Promise.all([
      adapter.getLocalConfig().catch(() => null),
      adapter.getDesktopIntegration().catch(() => null),
    ]).then(([cfg, desktop]) => {
      if (!active) return;
      if (cfg) setLocalConfig(cfg);
      if (desktop) setDesktopIntegration(desktop);
    });
    return () => {
      active = false;
    };
  }, [settingsOpen, adapter]);

  const handleSelectTheme = useCallback(
    (nextTheme: ThemeId) => {
      setTheme(nextTheme);
      setSnapshot((prev) =>
        prev && prev.settings
          ? { ...prev, settings: { ...prev.settings, theme: nextTheme } }
          : prev
      );
      void adapter.updateSettings({ theme: nextTheme }).catch(() => {
        // Local persistence still applied
      });
    },
    [adapter]
  );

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
        if (isLocal && isValidThemeId(data.settings?.theme)) {
          setTheme(data.settings.theme);
        }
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

    void bootstrap();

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
        const nextSnap = payload as NodeDeckSnapshot;
        setSnapshot(nextSnap);
        setPendingApprovals(nextSnap.pendingApprovals ?? []);
        if (isValidThemeId(nextSnap.settings?.theme)) {
          setTheme(nextSnap.settings.theme);
        }
        return;
      }
      if (type === 'service_updated') {
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                services: payload.services ?? prev.services,
                detectedServices:
                  payload.detectedServices ?? prev.detectedServices,
              }
            : prev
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
        if (isValidThemeId(payload.settings.theme)) {
          setTheme(payload.settings.theme);
        }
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
      } else if (type === 'storage_updated' && payload.storage) {
        const nextStorage = payload.storage;
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                storage: nextStorage,
                lowDiskAlert:
                  payload.lowDiskAlert ?? nextStorage.lowDiskAlert,
              }
            : prev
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
        if (isValidThemeId(updated.theme)) {
          setTheme(updated.theme);
        }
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

  const handleTriggerSelfUpdate = useCallback(async () => {
    try {
      const res = await adapter.triggerSelfUpdate();
      pushToast(res.ok ? 'info' : 'warn', res.message);
    } catch (err) {
      pushToast(
        'error',
        formatErrorMessage(err, 'No se pudo iniciar actualización.')
      );
    }
  }, [adapter, pushToast]);

  const handleInitLocalConfig = useCallback(async () => {
    try {
      const info = await adapter.initLocalConfig();
      setLocalConfig(info);
      pushToast('success', 'Plantilla nodedeck.local.json creada.');
    } catch (err) {
      pushToast(
        'error',
        formatErrorMessage(err, 'No se pudo crear nodedeck.local.json.')
      );
    }
  }, [adapter, pushToast]);

  const handleReloadLocalConfig = useCallback(async () => {
    try {
      const result = await adapter.reloadLocalConfig();
      setLocalConfig(result);
      const refreshed = await adapter.getInitialSnapshot();
      setSnapshot(refreshed);
      if (isValidThemeId(refreshed.settings?.theme)) {
        setTheme(refreshed.settings.theme);
      }
      pushToast(
        'success',
        `Configuración local recargada (${refreshed.projects.length} proyectos, ${refreshed.mcpServers.length} MCPs).`
      );
    } catch (err) {
      pushToast(
        'error',
        formatErrorMessage(err, 'No se pudo recargar la configuración local.')
      );
    }
  }, [adapter, pushToast]);

  const handleToggleWindowsStartup = useCallback(
    async (enabled: boolean) => {
      try {
        const res = await adapter.setWindowsStartup(enabled);
        setDesktopIntegration(res.status);
        pushToast(res.ok ? 'success' : 'info', res.message);
      } catch (err) {
        pushToast(
          'error',
          formatErrorMessage(err, 'No se pudo cambiar el inicio con Windows.')
        );
      }
    },
    [adapter, pushToast]
  );

  const handleInstallDesktopShortcuts = useCallback(async () => {
    try {
      const res = await adapter.installDesktopShortcuts();
      setDesktopIntegration(res.status);
      pushToast(res.ok ? 'success' : 'info', res.message);
    } catch (err) {
      pushToast(
        'error',
        formatErrorMessage(err, 'No se pudieron crear los accesos directos.')
      );
    }
  }, [adapter, pushToast]);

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
        if (isValidThemeId(fresh.settings?.theme)) {
          setTheme(fresh.settings.theme);
        }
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
      if (!result.silent && result.message) {
        pushToast('info', result.message);
      }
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

  const handleStopDetectedService = useCallback(
    async (pid: number) => {
      try {
        const res = await adapter.stopDetectedService(pid);
        if (res.detectedServices) {
          setSnapshot((prev) =>
            prev ? { ...prev, detectedServices: res.detectedServices } : prev
          );
        }
        pushToast(res.ok ? 'success' : 'warn', res.message);
      } catch (err) {
        pushToast(
          'error',
          formatErrorMessage(err, 'No se pudo detener el proceso.')
        );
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

  const handleToggleLockOverride = useCallback(async () => {
    try {
      const currentCount = snapshot?.agents.activeAgentsCount ?? 0;
      const nextAgents = await adapter.setAgentsLockOverride(
        currentCount > 0 ? 0 : 1
      );
      setSnapshot((prev) => (prev ? { ...prev, agents: nextAgents } : prev));
    } catch (err) {
      pushToast('error', formatErrorMessage(err, 'Error cambiando bloqueo.'));
    }
  }, [adapter, snapshot?.agents.activeAgentsCount, pushToast]);

  const handleRescanProjects = useCallback(async () => {
    try {
      const projects = await adapter.rescanProjects();
      setSnapshot((prev) => (prev ? { ...prev, projects } : prev));
      pushToast('info', `${projects.length} proyectos locales detectados.`);
    } catch (err) {
      pushToast(
        'error',
        formatErrorMessage(err, 'Error al reescanear proyectos.')
      );
    }
  }, [adapter, pushToast]);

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

  const handleCopyProjectContext = useCallback(
    async (projectId: string) => {
      try {
        const res = await adapter.getProjectContext(projectId);
        const copied = await copyTextSafe(res.markdown);
        if (copied) {
          pushToast(
            'success',
            `Contexto de ${res.projectName} copiado (${res.charCount} car.).`
          );
        } else {
          pushToast('warn', 'No se pudo copiar al portapapeles.');
        }
      } catch (err) {
        pushToast(
          'error',
          formatErrorMessage(err, 'Error al exportar contexto.')
        );
      }
    },
    [adapter, pushToast]
  );

  const handleCreateProjectCheckpoint = useCallback(
    async (projectId: string) => {
      try {
        const res = await adapter.createProjectCheckpoint(projectId);
        pushToast(res.ok ? 'success' : 'warn', res.message);
      } catch (err) {
        pushToast(
          'error',
          formatErrorMessage(err, 'Error al crear checkpoint Git.')
        );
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
      pushToast(
        result.movedCount > 0 ? 'success' : 'info',
        result.movedCount > 0
          ? `${result.movedCount} notas clasificadas.`
          : 'Sin coincidencias exactas en inbox.'
      );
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

  const handleScanStorage = useCallback(async () => {
    setStorageScanning(true);
    try {
      const next = await adapter.scanStorage();
      setSnapshot((prev) =>
        prev
          ? { ...prev, storage: next, lowDiskAlert: next.lowDiskAlert }
          : prev
      );
      pushToast('info', `Disco escaneado · ${next.disk.freeGb.toFixed(1)} GB libres.`);
    } catch (err) {
      pushToast('error', formatErrorMessage(err, 'Error al escanear disco.'));
    } finally {
      setStorageScanning(false);
    }
  }, [adapter, pushToast]);

  const handleCleanStorage = useCallback(
    async (payload: StorageCleanPayload) => {
      setStorageCleaning(true);
      try {
        const res = await adapter.cleanStorage(payload);
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                storage: res.storage,
                lowDiskAlert: res.storage.lowDiskAlert,
              }
            : prev
        );
        const freedLabel =
          res.freedMb >= 1024
            ? `${(res.freedMb / 1024).toFixed(2)} GB`
            : `${Math.round(res.freedMb)} MB`;
        const skippedSuffix =
          res.skippedCount > 0 ? ` (${res.skippedCount} omitidos)` : '';
        pushToast('success', `Liberados ${freedLabel}${skippedSuffix}.`);
      } catch (err) {
        pushToast('error', formatErrorMessage(err, 'Error al limpiar caché.'));
      } finally {
        setStorageCleaning(false);
      }
    },
    [adapter, pushToast]
  );

  const handleQuickCleanStorage = useCallback(() => {
    void handleCleanStorage({
      categories: ['media_caches', 'safe_temps'],
      confirmDevArtifacts: false,
      includeJellyfin: true,
    });
  }, [handleCleanStorage]);

  const handleAddStorageTarget = useCallback(
    async (label: string, path: string, tier: StorageTier) => {
      try {
        const next = await adapter.addStorageTarget(label, path, tier);
        setSnapshot((prev) =>
          prev
            ? { ...prev, storage: next, lowDiskAlert: next.lowDiskAlert }
            : prev
        );
        pushToast('success', `Carpeta "${label}" agregada.`);
      } catch (err) {
        pushToast('error', formatErrorMessage(err, 'No se pudo agregar carpeta.'));
      }
    },
    [adapter, pushToast]
  );

  const handleToggleStorageTarget = useCallback(
    async (targetId: string, enabled: boolean) => {
      try {
        const next = await adapter.toggleStorageTarget(targetId, enabled);
        setSnapshot((prev) =>
          prev
            ? { ...prev, storage: next, lowDiskAlert: next.lowDiskAlert }
            : prev
        );
      } catch (err) {
        pushToast('error', formatErrorMessage(err, 'Error actualizando objetivo.'));
      }
    },
    [adapter, pushToast]
  );

  const handleDeleteStorageTarget = useCallback(
    async (targetId: string) => {
      try {
        const next = await adapter.deleteStorageTarget(targetId);
        setSnapshot((prev) =>
          prev
            ? { ...prev, storage: next, lowDiskAlert: next.lowDiskAlert }
            : prev
        );
        pushToast('info', 'Carpeta eliminada.');
      } catch (err) {
        pushToast('error', formatErrorMessage(err, 'Error al eliminar carpeta.'));
      }
    },
    [adapter, pushToast]
  );

  const runningServicesCount = useMemo(
    () =>
      (snapshot?.services.filter((s) => s.status === 'RUNNING').length ?? 0) +
      (snapshot?.detectedServices?.length ?? 0),
    [snapshot?.services, snapshot?.detectedServices]
  );

  const inboxIdeasCount = useMemo(
    () => snapshot?.ideas.filter(isInboxIdea).length ?? 0,
    [snapshot?.ideas]
  );

  const hideCareerBar = Boolean(
    snapshot?.hideCareerBar || snapshot?.settings?.hideCareerBar
  );

  const lowDiskAlert = Boolean(
    snapshot?.storage?.lowDiskAlert ?? snapshot?.lowDiskAlert
  );

  const customStorageTargets = useMemo(
    () => (snapshot?.storage?.targets ?? []).filter((t) => t.custom),
    [snapshot?.storage?.targets]
  );

  return (
    <div className="w-screen h-screen overflow-hidden flex flex-col bg-[var(--nd-bg)] text-[var(--nd-fg)] select-none">
      {/* Pinned Top Window Chrome */}
      <WindowTitleBar
        connection={connection}
        idleGuard={snapshot?.idleGuard ?? { armed: false, timeoutSeconds: 60 }}
        lowDiskAlert={lowDiskAlert}
        theme={theme}
        nativeFrame={nativeFrame}
        onReconnect={handleReconnect}
        onToggleIdleGuard={handleToggleIdleGuard}
        onOpenStorageDrawer={() => setStorageDrawerOpen(true)}
        onSelectTheme={handleSelectTheme}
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
                  detectedServices={snapshot.detectedServices ?? []}
                  mcpServers={snapshot.mcpServers}
                  mcpProfiles={snapshot.mcpProfiles}
                  storage={snapshot.storage}
                  storageCleaning={storageCleaning}
                  storageScanning={storageScanning}
                  activeAgentsCount={snapshot.agents.activeAgentsCount}
                  connectionMode={connection.mode}
                  onControlService={handleControlService}
                  onStopDetectedService={(pid) =>
                    void handleStopDetectedService(pid)
                  }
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
                  onToggleLockOverride={() => void handleToggleLockOverride()}
                  onOpenSettings={() => setSettingsOpen(true)}
                  onScanStorage={() => void handleScanStorage()}
                  onQuickCleanStorage={handleQuickCleanStorage}
                  onOpenStorageDrawer={() => setStorageDrawerOpen(true)}
                />
              </TabErrorBoundary>
            )}

            {activeTab === 'projects' && (
              <TabErrorBoundary moduleName="Proyectos">
                <ProjectsTab
                  projects={snapshot.projects}
                  onProjectAction={handleProjectAction}
                  onCopyProjectContext={handleCopyProjectContext}
                  onCreateProjectCheckpoint={handleCreateProjectCheckpoint}
                  onRescanProjects={handleRescanProjects}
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
        connectionMode={connection.mode}
        settings={snapshot?.settings ?? FALLBACK_SETTINGS}
        customStorageTargets={customStorageTargets}
        activeTheme={theme}
        localConfig={localConfig}
        desktopIntegration={desktopIntegration}
        onSelectTheme={handleSelectTheme}
        onClose={() => setSettingsOpen(false)}
        onSave={handleSaveSettings}
        onValidate={handleValidateSettings}
        onTriggerSelfUpdate={handleTriggerSelfUpdate}
        onAddStorageTarget={handleAddStorageTarget}
        onDeleteStorageTarget={handleDeleteStorageTarget}
        onInitLocalConfig={handleInitLocalConfig}
        onReloadLocalConfig={handleReloadLocalConfig}
        onToggleWindowsStartup={handleToggleWindowsStartup}
        onInstallDesktopShortcuts={handleInstallDesktopShortcuts}
      />

      {/* Slide-over Storage & Media Guard Drawer */}
      {snapshot?.storage && (
        <StorageGuardDrawer
          open={storageDrawerOpen}
          storage={snapshot.storage}
          cleaning={storageCleaning}
          scanning={storageScanning}
          onClose={() => setStorageDrawerOpen(false)}
          onScan={() => void handleScanStorage()}
          onClean={handleCleanStorage}
          onToggleTarget={handleToggleStorageTarget}
          onAddTarget={handleAddStorageTarget}
          onDeleteTarget={handleDeleteStorageTarget}
        />
      )}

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
