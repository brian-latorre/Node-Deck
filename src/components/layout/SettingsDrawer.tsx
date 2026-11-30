import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  CheckCircle2,
  FolderSearch,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import type { PathValidationItem, RuntimeSettings } from '../../types/nodedeck';
import { Checkbox } from '../ui/Checkbox';
import { TextInput } from '../ui/TextInput';

interface SettingsDrawerProps {
  open: boolean;
  settings: RuntimeSettings;
  onClose: () => void;
  onSave: (patch: Partial<RuntimeSettings>) => Promise<void>;
  onValidate: (
    candidate: Partial<RuntimeSettings>
  ) => Promise<PathValidationItem[]>;
}

export function SettingsDrawer({
  open,
  settings,
  onClose,
  onSave,
  onValidate,
}: SettingsDrawerProps) {
  const [draft, setDraft] = useState<RuntimeSettings>(settings);
  const [newRoot, setNewRoot] = useState('');
  const [validations, setValidations] = useState<PathValidationItem[]>([]);
  const [validating, setValidating] = useState(false);
  const [saving, setSaving] = useState(false);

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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(draft);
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
        <span className="inline-flex items-center gap-1 text-[10.5px] font-mono text-[var(--nd-ok)]">
          <CheckCircle2 className="w-3 h-3" />
          <span>{item.detail}</span>
        </span>
      );
    }
    if (item.status === 'missing') {
      return (
        <span className="inline-flex items-center gap-1 text-[10.5px] font-mono text-[var(--nd-warn)]">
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
            transition={{ type: 'spring', stiffness: 380, damping: 34 }}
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
                  placeholder="C:\Dev\Tools\mcps"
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
                        className="text-[var(--nd-fg-subtle)] hover:text-[var(--nd-err)] p-1 rounded-full cursor-pointer shrink-0"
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

              {/* Focus bar visibility */}
              <div className="pt-2 border-t border-[var(--nd-border)]">
                <Checkbox
                  id="cfg-hide-career"
                  checked={draft.hideCareerBar}
                  onChange={(checked) =>
                    setDraft((prev) => ({ ...prev, hideCareerBar: checked }))
                  }
                  label="Ocultar barra de enfoque"
                />
              </div>

              <div className="pt-3 border-t border-[var(--nd-border)] flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => void handleValidate()}
                  disabled={validating}
                  className="h-9 px-3.5 rounded-full border border-[var(--nd-border-strong)] bg-[var(--nd-surface-muted)] hover:bg-[var(--nd-surface-hover)] text-xs font-medium text-[var(--nd-fg)] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <FolderSearch className="w-3.5 h-3.5 text-[var(--nd-accent)]" />
                  <span>{validating ? 'Validando...' : 'Detectar / Validar rutas'}</span>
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
