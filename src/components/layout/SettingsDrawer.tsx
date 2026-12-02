import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowDownToLine,
  CheckCircle2,
  Eye,
  EyeOff,
  FileJson,
  FolderSearch,
  HardDrive,
  Monitor,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ConnectionMode,
  DesktopIntegrationStatus,
  LocalConfigStatus,
  PathValidationItem,
  RuntimeSettings,
  StorageTargetItem,
  StorageTier,
  ThemeId,
} from '../../types/nodedeck';
import { THEMES } from '../../services/theme';
import { Checkbox } from '../ui/Checkbox';
import { NumberStepper } from '../ui/NumberStepper';
import { TextInput } from '../ui/TextInput';

interface SettingsDrawerProps {
  open: boolean;
  connectionMode?: ConnectionMode;
  settings: RuntimeSettings;
  customStorageTargets: StorageTargetItem[];
  activeTheme: ThemeId;
  localConfig?: LocalConfigStatus | null;
  desktopIntegration?: DesktopIntegrationStatus | null;
  onSelectTheme: (themeId: ThemeId) => void;
  onClose: () => void;
  onSave: (patch: Partial<RuntimeSettings>) => Promise<void>;
  onValidate: (
    candidate: Partial<RuntimeSettings>
  ) => Promise<PathValidationItem[]>;
  onTriggerSelfUpdate: () => Promise<void>;
  onAddStorageTarget: (
    label: string,
    path: string,
    tier: StorageTier
  ) => Promise<void>;
  onDeleteStorageTarget: (targetId: string) => Promise<void>;
  onInitLocalConfig?: () => Promise<void>;
  onReloadLocalConfig?: () => Promise<void>;
  onToggleWindowsStartup?: (enabled: boolean) => Promise<void>;
  onInstallDesktopShortcuts?: () => Promise<void>;
}

export function SettingsDrawer({
  open,
  connectionMode = 'mock',
  settings,
  customStorageTargets,
  activeTheme,
  localConfig,
  desktopIntegration,
  onSelectTheme,
  onClose,
  onSave,
  onValidate,
  onTriggerSelfUpdate,
  onAddStorageTarget,
  onDeleteStorageTarget,
  onInitLocalConfig,
  onReloadLocalConfig,
  onToggleWindowsStartup,
  onInstallDesktopShortcuts,
}: SettingsDrawerProps) {
  const [draft, setDraft] = useState<RuntimeSettings>(settings);
  const [newRoot, setNewRoot] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [newCacheLabel, setNewCacheLabel] = useState('');
  const [newCachePath, setNewCachePath] = useState('');
  const [addingCache, setAddingCache] = useState(false);
  const [validations, setValidations] = useState<PathValidationItem[]>([]);
  const [validating, setValidating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [updatingApp, setUpdatingApp] = useState(false);
  const [reloadingLocal, setReloadingLocal] = useState(false);
  const [installingShortcuts, setInstallingShortcuts] = useState(false);
  const [togglingStartup, setTogglingStartup] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft(settings);
    setValidations([]);
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [open, settings, onClose]);

  const handleValidate = async () => {
    setValidating(true);
    try {
      const results = await onValidate(draft);
      setValidations(results);
    } finally {
      setValidating(false);
    }
  };

  const handleSelfUpdate = async () => {
    setUpdatingApp(true);
    try {
      await onTriggerSelfUpdate();
    } finally {
      setUpdatingApp(false);
    }
  };

  const handleInitOrReloadLocal = async (mode: 'init' | 'reload') => {
    const fn = mode === 'init' ? onInitLocalConfig : onReloadLocalConfig;
    if (!fn || reloadingLocal) return;
    setReloadingLocal(true);
    try {
      await fn();
    } finally {
      setReloadingLocal(false);
    }
  };

  const handleInstallShortcuts = async () => {
    if (!onInstallDesktopShortcuts || installingShortcuts) return;
    setInstallingShortcuts(true);
    try {
      await onInstallDesktopShortcuts();
    } finally {
      setInstallingShortcuts(false);
    }
  };

  const handleToggleStartup = async (enabled: boolean) => {
    if (!onToggleWindowsStartup || togglingStartup) return;
    setTogglingStartup(true);
    try {
      await onToggleWindowsStartup(enabled);
    } finally {
      setTogglingStartup(false);
    }
  };

  const handleAddRoot = () => {
    const clean = newRoot.trim();
    if (!clean) return;
    if (draft.scanRoots.includes(clean)) {
      setNewRoot('');
      return;
    }
    setDraft((prev) => ({
      ...prev,
      scanRoots: [...prev.scanRoots, clean],
    }));
    setNewRoot('');
  };

  const handleRemoveRoot = (root: string) => {
    setDraft((prev) => ({
      ...prev,
      scanRoots: prev.scanRoots.filter((item) => item !== root),
    }));
  };

  const handleAddCustomCache = async () => {
    const label = newCacheLabel.trim();
    const path = newCachePath.trim();
    if (!label || !path) return;
    setAddingCache(true);
    try {
      await onAddStorageTarget(label, path, 'safe_temps');
      setNewCacheLabel('');
      setNewCachePath('');
    } finally {
      setAddingCache(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave({ ...draft, theme: activeTheme });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const statusByKey = new Map(validations.map((item) => [item.key, item]));

  const renderBadge = (key: string) => {
    const item = statusByKey.get(key);
    if (!item) return null;
    if (item.status === 'ok') {
      return (
        <span className="inline-flex items-center gap-1 text-[10.5px] font-mono text-[var(--status-ok)]">
          <CheckCircle2 className="w-3 h-3" />
          <span>{item.detail}</span>
        </span>
      );
    }
    if (item.status === 'missing') {
      return (
        <span className="inline-flex items-center gap-1 text-[10.5px] font-mono text-[var(--status-warn)]">
          <AlertTriangle className="w-3 h-3" />
          <span>{item.detail}</span>
        </span>
      );
    }
    return (
      <span className="text-[10.5px] font-mono text-[var(--nd-fg-subtle)]">
        {item.detail}
      </span>
    );
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
          />

          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-drawer-title"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 420, damping: 34 }}
            className="relative z-10 w-full max-w-md h-full bg-[var(--nd-surface)] border-l border-[var(--nd-border-strong)] shadow-2xl flex flex-col"
          >
            <div className="px-5 py-3.5 border-b border-[var(--nd-border)] flex items-center justify-between gap-2 shrink-0">
              <h2
                id="settings-drawer-title"
                className="text-sm font-semibold text-[var(--nd-fg)]"
              >
                Ajustes
              </h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="Cerrar ajustes"
                className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSubmit}
              className="flex-1 overflow-y-auto nd-scroll p-5 space-y-4"
            >
              {/* Multi-Theme Picker */}
              <div className="space-y-2 pb-3 border-b border-[var(--nd-border)]">
                <span className="text-xs font-medium text-[var(--nd-fg)]">
                  Tema visual
                </span>
                <div className="grid grid-cols-5 gap-1.5">
                  {THEMES.map((item) => {
                    const selected = activeTheme === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          onSelectTheme(item.id);
                          setDraft((prev) => ({ ...prev, theme: item.id }));
                        }}
                        aria-pressed={selected}
                        title={item.label}
                        className={`relative p-1.5 rounded-xl border flex flex-col items-center gap-1 transition-colors cursor-pointer ${
                          selected
                            ? 'border-[var(--nd-accent)] bg-[var(--nd-surface-muted)]'
                            : 'border-[var(--nd-border)] bg-[var(--nd-bg)] hover:border-[var(--nd-border-strong)]'
                        }`}
                      >
                        {selected && (
                          <motion.span
                            layoutId="nodedeck-settings-theme-active"
                            transition={{
                              type: 'spring',
                              stiffness: 420,
                              damping: 32,
                            }}
                            className="absolute inset-0 rounded-xl border border-[var(--nd-accent)] bg-[var(--nd-accent-soft)] pointer-events-none"
                          />
                        )}
                        <span
                          className="relative z-10 w-6 h-4 rounded-md border border-[var(--nd-border-strong)] flex items-center justify-end p-0.5"
                          style={{ backgroundColor: item.swatchBg }}
                        >
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: item.swatchAccent }}
                          />
                        </span>
                        <span className="relative z-10 text-[10px] font-medium text-[var(--nd-fg)] truncate max-w-full">
                          {item.shortLabel}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* MCP Directory */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="cfg-mcp-dir"
                    className="text-xs font-medium text-[var(--nd-fg)]"
                  >
                    Carpeta MCP
                  </label>
                  {renderBadge('mcpDirectory')}
                </div>
                <TextInput
                  id="cfg-mcp-dir"
                  size="sm"
                  mono
                  value={draft.mcpDirectory}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, mcpDirectory: e.target.value }))
                  }
                  placeholder="C:\Dev\Tools\MCPs"
                />
              </div>

              {/* Scripts Directory (Auto-Discovered Local Services) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="cfg-scripts-dir"
                    className="text-xs font-medium text-[var(--nd-fg)]"
                  >
                    Carpeta Scripts
                  </label>
                  {renderBadge('scriptsDir')}
                </div>
                <TextInput
                  id="cfg-scripts-dir"
                  size="sm"
                  mono
                  value={draft.scriptsDir ?? ''}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, scriptsDir: e.target.value }))
                  }
                  placeholder="C:\Dev\Tools\Scripts"
                />
              </div>

              {/* MCP Switch Script */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="cfg-mcp-script"
                    className="text-xs font-medium text-[var(--nd-fg)]"
                  >
                    Script MCP Switch
                  </label>
                  {renderBadge('mcpSwitchScript')}
                </div>
                <TextInput
                  id="cfg-mcp-script"
                  size="sm"
                  mono
                  value={draft.mcpSwitchScript}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      mcpSwitchScript: e.target.value,
                    }))
                  }
                  placeholder="C:\Dev\Tools\Scripts\mcp_switch.py"
                />
              </div>

              {/* MCP Client Config JSON */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="cfg-mcp-client"
                    className="text-xs font-medium text-[var(--nd-fg)]"
                  >
                    Config JSON cliente
                  </label>
                  {renderBadge('mcpClientConfigPath')}
                </div>
                <TextInput
                  id="cfg-mcp-client"
                  size="sm"
                  mono
                  value={draft.mcpClientConfigPath}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      mcpClientConfigPath: e.target.value,
                    }))
                  }
                  placeholder="%APPDATA%\Claude\claude_desktop_config.json"
                />
              </div>

              {/* Telemetry JSONL */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="cfg-transcript"
                    className="text-xs font-medium text-[var(--nd-fg)]"
                  >
                    Logs JSONL
                  </label>
                  {renderBadge('transcriptPath')}
                </div>
                <TextInput
                  id="cfg-transcript"
                  size="sm"
                  mono
                  value={draft.transcriptPath}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, transcriptPath: e.target.value }))
                  }
                  placeholder="~/.nodedeck/logs/transcript.jsonl"
                />
              </div>

              {/* Obsidian Daily */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="cfg-obsidian"
                    className="text-xs font-medium text-[var(--nd-fg)]"
                  >
                    Obsidian Daily
                  </label>
                  {renderBadge('obsidianDailyDir')}
                </div>
                <TextInput
                  id="cfg-obsidian"
                  size="sm"
                  mono
                  value={draft.obsidianDailyDir}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      obsidianDailyDir: e.target.value,
                    }))
                  }
                  placeholder="C:\Vault\Daily"
                />
              </div>

              {/* Scan Roots */}
              <div className="space-y-2 pt-1 border-t border-[var(--nd-border)]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--nd-fg)]">
                    Raíces de proyectos
                  </span>
                  {renderBadge('scanRoots')}
                </div>

                <div className="space-y-1.5">
                  {draft.scanRoots.map((root) => (
                    <div
                      key={root}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border border-[var(--nd-border)] bg-[var(--nd-bg)]"
                    >
                      <span className="font-mono text-[11px] text-[var(--nd-fg-muted)] truncate">
                        {root}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveRoot(root)}
                        aria-label={`Eliminar raíz ${root}`}
                        className="text-[var(--nd-fg-subtle)] hover:text-[var(--status-danger)] p-1 rounded-full cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <TextInput
                    size="sm"
                    mono
                    containerClassName="flex-1"
                    value={newRoot}
                    onChange={(e) => setNewRoot(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddRoot();
                      }
                    }}
                    placeholder="C:\Dev\NuevaCarpeta"
                    aria-label="Nueva raíz de proyectos"
                  />
                  <button
                    type="button"
                    onClick={handleAddRoot}
                    aria-label="Agregar raíz"
                    className="h-8 px-2.5 rounded-xl border border-[var(--nd-border-strong)] bg-[var(--nd-surface-muted)] hover:bg-[var(--nd-surface-hover)] text-xs font-medium text-[var(--nd-fg)] flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Almacenamiento y Jellyfin */}
              <div className="space-y-3 pt-2 border-t border-[var(--nd-border)]">
                <div className="flex items-center gap-1.5">
                  <HardDrive className="w-3.5 h-3.5 text-[var(--nd-accent)]" />
                  <span className="text-xs font-semibold text-[var(--nd-fg)]">
                    Almacenamiento y Jellyfin
                  </span>
                </div>

                <Checkbox
                  id="cfg-jellyfin-enabled"
                  checked={Boolean(draft.jellyfinEnabled)}
                  onChange={(checked) =>
                    setDraft((prev) => ({ ...prev, jellyfinEnabled: checked }))
                  }
                  label="Activar conector Jellyfin"
                />

                <div className="space-y-1.5">
                  <label
                    htmlFor="cfg-jellyfin-url"
                    className="text-xs font-medium text-[var(--nd-fg)]"
                  >
                    Jellyfin URL
                  </label>
                  <TextInput
                    id="cfg-jellyfin-url"
                    size="sm"
                    mono
                    value={draft.jellyfinUrl ?? ''}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, jellyfinUrl: e.target.value }))
                    }
                    placeholder="http://127.0.0.1:8096"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="cfg-jellyfin-key"
                    className="text-xs font-medium text-[var(--nd-fg)]"
                  >
                    API Key
                  </label>
                  <div className="flex items-center gap-1.5">
                    <TextInput
                      id="cfg-jellyfin-key"
                      type={showApiKey ? 'text' : 'password'}
                      size="sm"
                      mono
                      containerClassName="flex-1"
                      autoComplete="off"
                      value={draft.jellyfinApiKey ?? ''}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          jellyfinApiKey: e.target.value,
                        }))
                      }
                      placeholder="Clave local de Jellyfin"
                    />
                    <button
                      type="button"
                      onClick={() => setShowApiKey((prev) => !prev)}
                      aria-label={showApiKey ? 'Ocultar API Key' : 'Mostrar API Key'}
                      className="w-8 h-8 rounded-lg border border-[var(--nd-border-strong)] bg-[var(--nd-surface-muted)] hover:bg-[var(--nd-surface-hover)] text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] flex items-center justify-center cursor-pointer shrink-0"
                    >
                      {showApiKey ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-[var(--nd-fg)] block">
                      Umbral alerta (GB)
                    </span>
                    <NumberStepper
                      value={Number(draft.lowDiskThresholdGb ?? 20)}
                      min={5}
                      max={200}
                      step={5}
                      suffix="GB"
                      ariaLabel="Umbral alerta GB"
                      onChange={(val) =>
                        setDraft((prev) => ({ ...prev, lowDiskThresholdGb: val }))
                      }
                    />
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-[var(--nd-fg)] block">
                      Días inactividad (dev)
                    </span>
                    <NumberStepper
                      value={Number(draft.devInactiveDays ?? 30)}
                      min={7}
                      max={180}
                      step={5}
                      suffix="d"
                      ariaLabel="Días inactividad dev"
                      onChange={(val) =>
                        setDraft((prev) => ({ ...prev, devInactiveDays: val }))
                      }
                    />
                  </div>
                </div>

                {/* Custom cache folders */}
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-[var(--nd-fg)] block">
                    Carpetas de caché custom
                  </span>

                  {customStorageTargets.length > 0 && (
                    <div className="space-y-1.5">
                      {customStorageTargets.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border border-[var(--nd-border)] bg-[var(--nd-bg)]"
                        >
                          <div className="min-w-0">
                            <div className="text-[11px] font-medium text-[var(--nd-fg)] truncate">
                              {item.label}
                            </div>
                            <div className="font-mono text-[10.5px] text-[var(--nd-fg-subtle)] truncate">
                              {item.path}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void onDeleteStorageTarget(item.id)}
                            aria-label={`Eliminar caché ${item.label}`}
                            className="text-[var(--nd-fg-subtle)] hover:text-[var(--status-danger)] p-1 rounded-full cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center gap-1.5">
                    <TextInput
                      size="sm"
                      containerClassName="w-28 shrink-0"
                      value={newCacheLabel}
                      onChange={(e) => setNewCacheLabel(e.target.value)}
                      placeholder="Nombre"
                      aria-label="Nombre carpeta caché custom"
                    />
                    <TextInput
                      size="sm"
                      mono
                      containerClassName="flex-1"
                      value={newCachePath}
                      onChange={(e) => setNewCachePath(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleAddCustomCache();
                        }
                      }}
                      placeholder="C:\Users\Dev\AppData\Local\..."
                      aria-label="Ruta carpeta caché custom"
                    />
                    <button
                      type="button"
                      disabled={addingCache || !newCacheLabel.trim() || !newCachePath.trim()}
                      onClick={() => void handleAddCustomCache()}
                      aria-label="Agregar carpeta de caché"
                      className="h-8 px-2.5 rounded-xl border border-[var(--nd-border-strong)] bg-[var(--nd-surface-muted)] hover:bg-[var(--nd-surface-hover)] text-xs font-medium text-[var(--nd-fg)] flex items-center gap-1 cursor-pointer disabled:opacity-45 shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Escritorio e Inicio de Windows */}
              <div className="space-y-2.5 pt-2 border-t border-[var(--nd-border)]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Monitor className="w-3.5 h-3.5 text-[var(--nd-accent)]" />
                    <span className="text-xs font-semibold text-[var(--nd-fg)]">
                      Escritorio e Inicio de Windows
                    </span>
                  </div>
                  {desktopIntegration?.supported && (
                    <span className="font-mono text-[10.5px] text-[var(--status-ok)]">
                      {desktopIntegration.desktopShortcutExists
                        ? 'Instalado'
                        : 'Sin acceso'}
                    </span>
                  )}
                </div>

                {desktopIntegration?.supported ? (
                  <div className="space-y-2 rounded-xl border border-[var(--nd-border)] bg-[var(--nd-bg)] p-3">
                    <Checkbox
                      id="cfg-win-startup"
                      checked={Boolean(desktopIntegration.startupEnabled)}
                      disabled={togglingStartup}
                      onChange={(checked) => void handleToggleStartup(checked)}
                      label="Iniciar automáticamente con Windows (en bandeja)"
                    />

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] text-[var(--nd-fg-muted)]">
                        {desktopIntegration.desktopShortcutExists
                          ? 'Acceso en Escritorio y Menú Inicio listo.'
                          : 'Crea acceso directo en Escritorio y Menú Inicio.'}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleInstallShortcuts()}
                        disabled={installingShortcuts}
                        className="h-7 px-3 rounded-full border border-[var(--nd-border-strong)] bg-[var(--nd-surface-muted)] hover:bg-[var(--nd-surface-hover)] text-[11px] font-medium text-[var(--nd-fg)] cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        {installingShortcuts
                          ? 'Creando...'
                          : desktopIntegration.desktopShortcutExists
                            ? 'Actualizar accesos'
                            : 'Crear acceso directo'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-[var(--nd-fg-muted)] leading-relaxed">
                    {connectionMode === 'local'
                      ? 'Integración de accesos directos solo disponible en Windows 11.'
                      : 'En tu PC Windows ejecuta Instalar_NodeDeck_Escritorio.bat una vez para crear el acceso directo en Escritorio y activar el inicio en bandeja.'}
                  </p>
                )}
              </div>

              {/* Configuración local sin conflictos (nodedeck.local.json) */}
              <div className="space-y-2 pt-2 border-t border-[var(--nd-border)]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <FileJson className="w-3.5 h-3.5 text-[var(--nd-accent)]" />
                    <span className="text-xs font-semibold text-[var(--nd-fg)]">
                      Configuración local (sin conflictos Git)
                    </span>
                  </div>
                  <span
                    className={`font-mono text-[10.5px] ${
                      localConfig?.exists
                        ? 'text-[var(--status-ok)]'
                        : 'text-[var(--nd-fg-subtle)]'
                    }`}
                  >
                    {localConfig?.exists ? 'Activa' : 'Plantilla'}
                  </span>
                </div>

                <div className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-bg)] p-3 space-y-2">
                  <p className="text-[11px] text-[var(--nd-fg-muted)] leading-relaxed">
                    Tu agente local puede editar{' '}
                    <span className="font-mono text-[var(--nd-fg)]">
                      nodedeck.local.json
                    </span>{' '}
                    (ignorado por Git) para adaptar rutas, MCPs y servicios sin
                    conflictos en cada{' '}
                    <span className="font-mono">git pull</span>.
                  </p>

                  {localConfig?.path && (
                    <div className="font-mono text-[10.5px] text-[var(--nd-fg-subtle)] truncate">
                      {localConfig.path}
                    </div>
                  )}

                  <div className="flex items-center gap-2 pt-0.5">
                    {!localConfig?.exists && onInitLocalConfig && (
                      <button
                        type="button"
                        onClick={() => void handleInitOrReloadLocal('init')}
                        disabled={reloadingLocal}
                        className="h-7 px-3 rounded-full border border-[var(--nd-accent-border)] bg-[var(--nd-accent-soft)] hover:brightness-110 text-[11px] font-medium text-[var(--nd-accent)] cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        Crear plantilla
                      </button>
                    )}

                    {onReloadLocalConfig && (
                      <button
                        type="button"
                        onClick={() => void handleInitOrReloadLocal('reload')}
                        disabled={reloadingLocal}
                        className="h-7 px-3 rounded-full border border-[var(--nd-border-strong)] bg-[var(--nd-surface-muted)] hover:bg-[var(--nd-surface-hover)] text-[11px] font-medium text-[var(--nd-fg)] flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <RefreshCw
                          className={`w-3 h-3 text-[var(--nd-accent)] ${
                            reloadingLocal ? 'animate-spin' : ''
                          }`}
                        />
                        <span>
                          {reloadingLocal ? 'Recargando...' : 'Recargar ahora'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Focus bar visibility + Self-Update */}
              <div className="pt-2 border-t border-[var(--nd-border)] flex items-center justify-between gap-2">
                <Checkbox
                  id="cfg-hide-career"
                  checked={draft.hideCareerBar}
                  onChange={(checked) =>
                    setDraft((prev) => ({ ...prev, hideCareerBar: checked }))
                  }
                  label="Ocultar barra de enfoque"
                />

                <button
                  type="button"
                  onClick={() => void handleSelfUpdate()}
                  disabled={updatingApp}
                  title="Ejecutar update.ps1 (pull, build y reinicio)"
                  className="h-7 px-3 rounded-full border border-[var(--nd-border-strong)] bg-[var(--nd-surface-muted)] hover:bg-[var(--nd-surface-hover)] text-[11px] font-medium text-[var(--nd-fg)] flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 whitespace-nowrap"
                >
                  <ArrowDownToLine className="w-3 h-3 text-[var(--nd-accent)]" />
                  <span>{updatingApp ? 'Actualizando...' : 'Actualizar'}</span>
                </button>
              </div>

              <div className="pt-3 border-t border-[var(--nd-border)] flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => void handleValidate()}
                  disabled={validating}
                  className="h-9 px-3.5 rounded-full border border-[var(--nd-border-strong)] bg-[var(--nd-surface-muted)] hover:bg-[var(--nd-surface-hover)] text-xs font-medium text-[var(--nd-fg)] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <FolderSearch className="w-3.5 h-3.5 text-[var(--nd-accent)]" />
                  <span>{validating ? 'Validando...' : 'Validar rutas'}</span>
                </button>

                <button
                  type="submit"
                  disabled={saving}
                  className="h-9 px-4 rounded-full nd-cta-gradient text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{saving ? 'Guardando...' : 'Guardar'}</span>
                </button>
              </div>
            </form>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
