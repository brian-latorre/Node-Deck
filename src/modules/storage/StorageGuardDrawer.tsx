import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  HardDrive,
  Lock,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  StorageCleanPayload,
  StorageScanState,
  StorageTargetItem,
  StorageTier,
} from '../../types/nodedeck';
import { Checkbox } from '../../components/ui/Checkbox';
import { TextInput } from '../../components/ui/TextInput';

interface StorageGuardDrawerProps {
  open: boolean;
  storage: StorageScanState;
  cleaning: boolean;
  scanning: boolean;
  onClose: () => void;
  onScan: () => void;
  onClean: (payload: StorageCleanPayload) => Promise<void>;
  onToggleTarget: (targetId: string, enabled: boolean) => Promise<void>;
  onAddTarget: (
    label: string,
    path: string,
    tier: StorageTier
  ) => Promise<void>;
  onDeleteTarget: (targetId: string) => Promise<void>;
}

const TIER_ORDER: Array<{
  id: StorageTier;
  title: string;
  badge: string;
}> = [
  { id: 'media_caches', title: 'Caché media', badge: 'Nivel 1' },
  { id: 'safe_temps', title: 'Temporales seguros', badge: 'Nivel 1' },
  { id: 'dev_artifacts', title: 'Artefactos dev inactivos', badge: 'Nivel 2' },
];

function formatSizeMb(mb: number): string {
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2)} GB`;
  }
  return `${Math.round(mb)} MB`;
}

function lockReasonLabel(reason: string): string {
  if (reason === 'app_running') return 'En uso';
  if (reason === 'active_transcodes') return 'Transcode';
  if (reason === 'offline') return 'Offline';
  return 'Bloqueado';
}

export function StorageGuardDrawer({
  open,
  storage,
  cleaning,
  scanning,
  onClose,
  onScan,
  onClean,
  onToggleTarget,
  onAddTarget,
  onDeleteTarget,
}: StorageGuardDrawerProps) {
  const [confirmDev, setConfirmDev] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newPath, setNewPath] = useState('');
  const [newTier, setNewTier] = useState<StorageTier>('safe_temps');
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    if (!open) return;
    setConfirmDev(false);
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [open, onClose]);

  const groupedTargets = useMemo(() => {
    const map: Record<StorageTier, StorageTargetItem[]> = {
      media_caches: [],
      safe_temps: [],
      dev_artifacts: [],
    };
    for (const target of storage.targets) {
      map[target.tier].push(target);
    }
    return map;
  }, [storage.targets]);

  const selectedTargets = useMemo(
    () => storage.targets.filter((t) => t.enabled && !t.lockedReason),
    [storage.targets]
  );

  const hasSelectedDevArtifacts = useMemo(
    () => selectedTargets.some((t) => t.tier === 'dev_artifacts'),
    [selectedTargets]
  );

  const selectedBytes = useMemo(
    () => selectedTargets.reduce((acc, t) => acc + t.bytes, 0),
    [selectedTargets]
  );

  const selectedMb = selectedBytes / (1024 * 1024);

  const canExecuteClean =
    !cleaning &&
    selectedTargets.length > 0 &&
    (!hasSelectedDevArtifacts || confirmDev);

  const handleRunCleanup = async () => {
    if (!canExecuteClean) return;
    const targetIds = selectedTargets.map((t) => t.id);
    const categories = Array.from(new Set(selectedTargets.map((t) => t.tier)));
    await onClean({
      categories,
      targetIds,
      confirmDevArtifacts: hasSelectedDevArtifacts && confirmDev,
      includeJellyfin: targetIds.includes('jellyfin-native-tasks'),
    });
    setConfirmDev(false);
  };

  const handleAddCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = newLabel.trim();
    const path = newPath.trim();
    if (!label || !path) return;
    setAdding(true);
    try {
      await onAddTarget(label, path, newTier);
      setNewLabel('');
      setNewPath('');
    } finally {
      setAdding(false);
    }
  };

  const driveLabel = storage.disk.drive.replace(/\\+$/, '') || 'C:';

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
            aria-labelledby="storage-drawer-title"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 420, damping: 34 }}
            className="relative z-10 w-full max-w-lg h-full bg-[var(--nd-surface)] border-l border-[var(--nd-border-strong)] shadow-2xl flex flex-col"
          >
            {/* Header */}
            <div className="px-5 py-3.5 border-b border-[var(--nd-border)] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <HardDrive className="w-4 h-4 text-[var(--nd-accent)] shrink-0" />
                <h2
                  id="storage-drawer-title"
                  className="text-sm font-semibold text-[var(--nd-fg)]"
                >
                  Almacenamiento
                </h2>
                <span className="font-mono text-[11px] tabular-nums text-[var(--nd-fg-muted)] whitespace-nowrap">
                  {driveLabel} · {storage.disk.freeGb.toFixed(1)} GB libres
                </span>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={onScan}
                  disabled={scanning}
                  aria-label="Reescanear ahora"
                  title="Reescanear"
                  className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`}
                  />
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Cerrar panel de almacenamiento"
                  className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto nd-scroll p-5 space-y-4">
              {TIER_ORDER.map((tierMeta) => {
                const items = groupedTargets[tierMeta.id];
                const tierMb = storage.reclaimableMbByCategory[tierMeta.id] ?? 0;

                return (
                  <section key={tierMeta.id} className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h3 className="text-xs font-semibold text-[var(--nd-fg)]">
                          {tierMeta.title}
                        </h3>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-mono border ${
                            tierMeta.id === 'dev_artifacts'
                              ? 'border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] text-[var(--status-warn)]'
                              : 'border-[var(--nd-border)] bg-[var(--nd-bg)] text-[var(--nd-fg-muted)]'
                          }`}
                        >
                          {tierMeta.badge}
                        </span>
                      </div>
                      <span className="font-mono text-[11px] tabular-nums text-[var(--nd-fg-muted)]">
                        {formatSizeMb(tierMb)}
                      </span>
                    </div>

                    {items.length === 0 ? (
                      <div className="px-3 py-2.5 rounded-xl border border-[var(--nd-border)] bg-[var(--nd-bg)] text-[11px] text-[var(--nd-fg-subtle)]">
                        {tierMeta.id === 'dev_artifacts'
                          ? `Sin artefactos inactivos (>${storage.devInactiveDays} días).`
                          : 'Sin objetivos detectados.'}
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {items.map((item) => {
                          const isLocked = Boolean(item.lockedReason);
                          return (
                            <div
                              key={item.id}
                              className="p-2.5 rounded-xl border border-[var(--nd-border)] bg-[var(--nd-bg)] flex items-center gap-2.5"
                            >
                              <div className="shrink-0">
                                <Checkbox
                                  checked={item.enabled && !isLocked}
                                  disabled={isLocked}
                                  onChange={(next) =>
                                    void onToggleTarget(item.id, next)
                                  }
                                  label=""
                                  ariaLabel={`Seleccionar ${item.label}`}
                                  className="!w-auto !p-0 !border-0 !bg-transparent !gap-0"
                                />
                              </div>

                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="text-xs font-medium text-[var(--nd-fg)] truncate">
                                    {item.label}
                                  </span>
                                  {item.custom && (
                                    <span className="px-1.5 py-0.5 rounded-full text-[9.5px] font-mono border border-[var(--nd-border)] text-[var(--nd-fg-subtle)] shrink-0">
                                      Custom
                                    </span>
                                  )}
                                  {isLocked && item.lockedReason && (
                                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] text-[var(--status-warn)] inline-flex items-center gap-1 shrink-0">
                                      <Lock className="w-2.5 h-2.5" />
                                      <span>{lockReasonLabel(item.lockedReason)}</span>
                                    </span>
                                  )}
                                </div>
                                <div
                                  className="font-mono text-[10.5px] text-[var(--nd-fg-subtle)] truncate"
                                  title={item.path}
                                >
                                  {item.path}
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="font-mono text-xs font-semibold tabular-nums text-[var(--nd-fg)]">
                                  {item.id === 'jellyfin-native-tasks'
                                    ? 'API'
                                    : formatSizeMb(item.sizeMb)}
                                </span>
                                {item.custom && (
                                  <button
                                    type="button"
                                    onClick={() => void onDeleteTarget(item.id)}
                                    aria-label={`Eliminar carpeta ${item.label}`}
                                    className="w-6 h-6 rounded-full text-[var(--nd-fg-subtle)] hover:text-[var(--status-danger)] flex items-center justify-center cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}

              {/* Level 2 explicit confirmation for Tier 3 dev_artifacts */}
              {hasSelectedDevArtifacts && (
                <div className="p-3 rounded-xl border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--status-warn)]">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>Confirmación Nivel 2 requerida</span>
                  </div>
                  <Checkbox
                    id="storage-confirm-dev-l2"
                    checked={confirmDev}
                    onChange={setConfirmDev}
                    label="Confirmar borrado de artefactos dev inactivos"
                  />
                </div>
              )}

              {/* Add Custom Cache Path */}
              <form
                onSubmit={(e) => void handleAddCustom(e)}
                className="pt-3 border-t border-[var(--nd-border)] space-y-2.5"
              >
                <span className="text-xs font-semibold text-[var(--nd-fg)] block">
                  Agregar carpeta de caché
                </span>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <TextInput
                    size="sm"
                    value={newLabel}
                    onChange={(e) => setNewLabel(e.target.value)}
                    placeholder="Nombre (ej. Shader Cache)"
                    aria-label="Nombre de carpeta personalizada"
                  />
                  <TextInput
                    size="sm"
                    mono
                    value={newPath}
                    onChange={(e) => setNewPath(e.target.value)}
                    placeholder="C:\Users\Dev\AppData\Local\..."
                    aria-label="Ruta de carpeta personalizada"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div
                    role="radiogroup"
                    aria-label="Categoría de carpeta personalizada"
                    className="inline-flex items-center gap-1"
                  >
                    {(
                      [
                        ['media_caches', 'Media'],
                        ['safe_temps', 'Temp'],
                        ['dev_artifacts', 'Dev N2'],
                      ] as Array<[StorageTier, string]>
                    ).map(([tierKey, label]) => {
                      const active = newTier === tierKey;
                      return (
                        <button
                          key={tierKey}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => setNewTier(tierKey)}
                          className={`h-7 px-2.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                            active
                              ? 'border-[var(--nd-accent)] bg-[var(--nd-accent-soft)] text-[var(--nd-fg)]'
                              : 'border-[var(--nd-border)] bg-[var(--nd-bg)] text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)]'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="submit"
                    disabled={adding || !newLabel.trim() || !newPath.trim()}
                    className="h-7 px-3 rounded-full border border-[var(--nd-border-strong)] bg-[var(--nd-surface-muted)] hover:bg-[var(--nd-surface-hover)] text-xs font-medium text-[var(--nd-fg)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                  >
                    <Plus className="w-3.5 h-3.5 text-[var(--nd-accent)]" />
                    <span>{adding ? 'Agregando...' : 'Agregar'}</span>
                  </button>
                </div>
              </form>
            </div>

            {/* Footer */}
            <div className="px-5 py-3.5 border-t border-[var(--nd-border)] bg-[var(--nd-surface-muted)]/55 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="text-[11px] text-[var(--nd-fg-muted)]">
                  Seleccionado ({selectedTargets.length})
                </div>
                <div className="font-mono text-sm font-semibold tabular-nums text-[var(--nd-fg)]">
                  {formatSizeMb(selectedMb)}
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleRunCleanup()}
                disabled={!canExecuteClean}
                className="h-9 px-4 rounded-full nd-cta-gradient text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>
                  {cleaning ? 'Limpiando...' : 'Ejecutar limpieza'}
                </span>
              </button>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
