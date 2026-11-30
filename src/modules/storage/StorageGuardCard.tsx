import { HardDrive, RefreshCw, SlidersHorizontal, Sparkles, Tv } from 'lucide-react';
import type { StorageScanState } from '../../types/nodedeck';

interface StorageGuardCardProps {
  storage: StorageScanState;
  cleaning: boolean;
  scanning: boolean;
  onScan: () => void;
  onQuickCleanSafe: () => void;
  onOpenDrawer: () => void;
}

function formatSizeMb(mb: number): string {
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2)} GB`;
  }
  return `${Math.round(mb)} MB`;
}

export function StorageGuardCard({
  storage,
  cleaning,
  scanning,
  onScan,
  onQuickCleanSafe,
  onOpenDrawer,
}: StorageGuardCardProps) {
  const { disk, jellyfin, lowDiskAlert, reclaimableMbByCategory } = storage;
  const safeReclaimableMb =
    (reclaimableMbByCategory.media_caches ?? 0) +
    (reclaimableMbByCategory.safe_temps ?? 0);

  const totalDots = 24;
  const clampedPct = Math.max(0, Math.min(100, disk.usedPercent));
  const filledDots = Math.round((clampedPct / 100) * totalDots);

  const driveLabel = disk.drive.replace(/\\+$/, '') || 'C:';

  const jellyfinLabel = !jellyfin.enabled
    ? 'Jellyfin off'
    : !jellyfin.online
      ? 'Offline'
      : jellyfin.activeTranscodes > 0
        ? `Transcode · ${jellyfin.activeTranscodes}`
        : `Online · ${jellyfin.activeStreams} streams`;

  const jellyfinPillClass = !jellyfin.enabled
    ? 'border-[var(--nd-border)] bg-[var(--nd-bg)] text-[var(--nd-fg-subtle)]'
    : !jellyfin.online
      ? 'border-[var(--nd-border-strong)] bg-[var(--nd-surface-muted)] text-[var(--nd-fg-muted)]'
      : jellyfin.activeTranscodes > 0
        ? 'border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] text-[var(--status-warn)]'
        : 'border-[var(--status-ok-border)] bg-[var(--status-ok-bg)] text-[var(--status-ok)]';

  return (
    <section
      aria-label="Almacenamiento y media"
      className="rounded-2xl border border-[var(--nd-border)] bg-[var(--nd-surface)] p-4 space-y-3"
    >
      {/* Top Header Row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <HardDrive
            className={`w-4 h-4 shrink-0 ${
              lowDiskAlert ? 'text-[var(--status-warn)]' : 'text-[var(--nd-accent)]'
            }`}
          />
          <h2 className="text-sm font-semibold text-[var(--nd-fg)] whitespace-nowrap">
            Disco {driveLabel}
          </h2>
          <span
            className={`font-mono text-xs tabular-nums whitespace-nowrap ${
              lowDiskAlert
                ? 'text-[var(--status-warn)] font-semibold'
                : 'text-[var(--nd-fg-muted)]'
            }`}
          >
            {disk.freeGb.toFixed(1)} GB libres
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span
            title={
              jellyfin.online && jellyfin.serverName
                ? `${jellyfin.serverName} ${jellyfin.version ?? ''}`.trim()
                : jellyfin.error ?? 'Estado de Jellyfin'
            }
            className={`h-6 px-2.5 rounded-full border text-[10.5px] font-mono font-medium inline-flex items-center gap-1.5 whitespace-nowrap ${jellyfinPillClass}`}
          >
            <Tv className="w-3 h-3 shrink-0" />
            <span>{jellyfinLabel}</span>
          </span>

          <button
            type="button"
            onClick={onScan}
            disabled={scanning}
            aria-label="Reescanear almacenamiento"
            title="Reescanear disco y cachés"
            className="w-7 h-7 rounded-full border border-[var(--nd-border)] text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50 shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Dot-matrix Disk Usage Bar */}
      <div className="space-y-1.5">
        <div
          className="flex items-center justify-between gap-1"
          role="progressbar"
          aria-label={`Uso de disco ${driveLabel}`}
          aria-valuenow={Math.round(clampedPct)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          {Array.from({ length: totalDots }).map((_, idx) => {
            const active = idx < filledDots;
            return (
              <span
                key={idx}
                aria-hidden="true"
                className="w-1.5 h-2.5 rounded-full transition-colors"
                style={{
                  backgroundColor: active
                    ? lowDiskAlert
                      ? 'var(--status-warn)'
                      : 'var(--nd-accent)'
                    : 'var(--nd-dot-empty)',
                }}
              />
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[var(--nd-fg-muted)]">
          <span className="truncate">
            {disk.usedGb.toFixed(0)}/{disk.totalGb.toFixed(0)} GB ({clampedPct.toFixed(0)}%)
          </span>
          <span className="px-2 py-0.5 rounded-full border border-[var(--nd-border)] bg-[var(--nd-bg)] text-[var(--nd-fg)] whitespace-nowrap shrink-0">
            +{formatSizeMb(storage.reclaimableMb)} recuperables
          </span>
        </div>
      </div>

      {/* Action Footer */}
      <div className="flex items-center gap-2 pt-0.5">
        <button
          type="button"
          onClick={onQuickCleanSafe}
          disabled={cleaning || (safeReclaimableMb <= 0 && !jellyfin.online)}
          className="flex-1 h-8 px-3 rounded-full nd-cta-gradient text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
        >
          <Sparkles className="w-3.5 h-3.5 shrink-0" />
          <span>{cleaning ? 'Limpiando...' : 'Limpiar caché segura'}</span>
        </button>

        <button
          type="button"
          onClick={onOpenDrawer}
          className="h-8 px-3 rounded-full border border-[var(--nd-border-strong)] bg-[var(--nd-surface-muted)] hover:bg-[var(--nd-surface-hover)] text-xs font-medium text-[var(--nd-fg)] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
        >
          <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--nd-accent)]" />
          <span>Revisar</span>
        </button>
      </div>
    </section>
  );
}
