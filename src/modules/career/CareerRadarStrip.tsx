import { useState, useRef, useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown, Flame, Plus, Settings2, X } from 'lucide-react';
import type { CareerTrack } from '../../types/nodedeck';
import { DotProgressBar } from '../../components/charts/DotProgressBar';

interface CareerRadarStripProps {
  tracks: CareerTrack[];
  activeTrackId: string;
  onSelectTrack: (trackId: string) => void;
  onAdvanceStep: (trackId: string) => void;
  onAddTrack: (name: string, firstMilestone: string, totalSteps: number) => void;
}

export function CareerRadarStrip({
  tracks,
  activeTrackId,
  onSelectTrack,
  onAdvanceStep,
  onAddTrack,
}: CareerRadarStripProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newMilestone, setNewMilestone] = useState('');
  const [newSteps, setNewSteps] = useState('8');
  const [formError, setFormError] = useState<string | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const activeTrack =
    tracks.find((t) => t.id === activeTrackId) ?? tracks[0];

  useEffect(() => {
    if (!popoverOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(event.target as Node)
      ) {
        setPopoverOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [popoverOpen]);

  if (!activeTrack) return null;

  const progressPct =
    activeTrack.totalSteps > 0
      ? (activeTrack.completedSteps / activeTrack.totalSteps) * 100
      : 0;
  const isCompleted = activeTrack.completedSteps >= activeTrack.totalSteps;

  const handleCreateTrack = (e: React.FormEvent) => {
    e.preventDefault();
    if (newName.trim().length < 2) {
      setFormError('Escribe el nombre de la ruta.');
      return;
    }
    const parsedSteps = Number.parseInt(newSteps, 10);
    if (Number.isNaN(parsedSteps) || parsedSteps < 3 || parsedSteps > 20) {
      setFormError('Define entre 3 y 20 hitos.');
      return;
    }
    setFormError(null);
    onAddTrack(newName.trim(), newMilestone.trim(), parsedSteps);
    setNewName('');
    setNewMilestone('');
    setNewSteps('8');
    setPopoverOpen(false);
  };

  return (
    <section
      aria-label="Radar de estudio y prácticas"
      className="h-11 shrink-0 px-4 flex items-center justify-between gap-3 border-b border-[var(--nd-border)] bg-[var(--nd-bg)] relative z-30"
    >
      {/* Left: Track Selector + Dot Progress + Current Milestone */}
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <div className="relative shrink-0">
          <label htmlFor="career-track-select" className="sr-only">
            Ruta activa de estudio
          </label>
          <select
            id="career-track-select"
            value={activeTrack.id}
            onChange={(e) => onSelectTrack(e.target.value)}
            className="appearance-none h-7 pl-2.5 pr-7 rounded-md border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] text-xs font-semibold text-[var(--nd-fg)] cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
          >
            {tracks.map((track) => (
              <option key={track.id} value={track.id}>
                {track.name}
              </option>
            ))}
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-[var(--nd-fg-muted)] pointer-events-none absolute right-2 top-1/2 -translate-y-1/2" />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <DotProgressBar
            percent={progressPct}
            dots={10}
            tone={isCompleted ? 'ok' : 'accent'}
            compact
          />
          <span className="font-mono text-[11px] font-medium tabular-nums text-[var(--nd-fg-muted)] whitespace-nowrap">
            {activeTrack.completedSteps}/{activeTrack.totalSteps} hitos
          </span>
        </div>

        <span
          className="h-3.5 w-px bg-[var(--nd-border)] shrink-0 hidden sm:block"
          aria-hidden="true"
        />

        <p
          className="text-xs text-[var(--nd-fg-muted)] truncate min-w-0 hidden sm:block"
          title={`Hito actual: ${activeTrack.currentMilestone}`}
        >
          <span className="text-[var(--nd-fg)] font-medium">Hito:</span>{' '}
          {activeTrack.currentMilestone}
        </p>
      </div>

      {/* Right: Streak + Quick +1 Step + Manage Tracks Popover */}
      <div className="flex items-center gap-2 shrink-0" ref={popoverRef}>
        <div
          className="flex items-center gap-1 text-xs font-mono tabular-nums text-[var(--nd-warn)] whitespace-nowrap"
          title="Racha de días consecutivos en esta ruta"
        >
          <Flame className="w-3.5 h-3.5" />
          <span>{activeTrack.streakDays}d</span>
        </div>

        <button
          type="button"
          onClick={() => onAdvanceStep(activeTrack.id)}
          disabled={isCompleted}
          title={
            isCompleted
              ? 'Ruta completada. Selecciona otra ruta o crea una nueva.'
              : 'Suma 1 hito completado en la ruta activa'
          }
          className="h-7 px-2.5 rounded-md bg-[var(--nd-accent)] text-white text-xs font-semibold flex items-center gap-1 hover:brightness-110 disabled:opacity-45 disabled:cursor-not-allowed transition cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>+1 Hito</span>
        </button>

        <button
          type="button"
          onClick={() => setPopoverOpen((prev) => !prev)}
          aria-expanded={popoverOpen}
          aria-label="Gestionar rutas de estudio"
          className="h-7 px-2.5 rounded-md border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] text-xs font-medium text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
        >
          <Settings2 className="w-3.5 h-3.5" />
          <span>Rutas</span>
        </button>

        <AnimatePresence>
          {popoverOpen && (
            <motion.div
              initial={{ opacity: 0, y: 6, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.98 }}
              transition={{ type: 'spring', stiffness: 380, damping: 28 }}
              role="dialog"
              aria-label="Gestionar rutas de estudio"
              className="absolute right-4 top-10 w-80 rounded-xl border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] shadow-xl p-4 z-50"
            >
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-xs font-semibold text-[var(--nd-fg)]">
                  Rutas de estudio
                </h3>
                <button
                  type="button"
                  onClick={() => setPopoverOpen(false)}
                  aria-label="Cerrar panel de rutas"
                  className="text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] p-0.5 rounded cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="space-y-1.5 mb-3.5">
                {tracks.map((track) => {
                  const isCurrent = track.id === activeTrack.id;
                  return (
                    <button
                      key={track.id}
                      type="button"
                      onClick={() => {
                        onSelectTrack(track.id);
                        setPopoverOpen(false);
                      }}
                      className={`w-full text-left px-2.5 py-2 rounded-lg border text-xs transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                        isCurrent
                          ? 'border-[var(--nd-accent)] bg-[var(--nd-accent-soft)] text-[var(--nd-fg)]'
                          : 'border-[var(--nd-border)] hover:bg-[var(--nd-surface-muted)] text-[var(--nd-fg-muted)]'
                      }`}
                    >
                      <span className="font-medium truncate text-[var(--nd-fg)]">
                        {track.name}
                      </span>
                      <span className="font-mono text-[11px] tabular-nums shrink-0">
                        {track.completedSteps}/{track.totalSteps}
                      </span>
                    </button>
                  );
                })}
              </div>

              <form
                onSubmit={handleCreateTrack}
                className="pt-3 border-t border-[var(--nd-border)] space-y-2"
              >
                <div className="text-[11px] font-semibold text-[var(--nd-fg)]">
                  Nueva ruta
                </div>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Nombre (ej. Docker & CI)"
                  className="w-full h-8 px-2.5 rounded-md border border-[var(--nd-border-strong)] bg-[var(--nd-bg)] text-xs text-[var(--nd-fg)] placeholder:text-[var(--nd-fg-subtle)] focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
                />
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newMilestone}
                    onChange={(e) => setNewMilestone(e.target.value)}
                    placeholder="Primer hito"
                    className="flex-1 h-8 px-2.5 rounded-md border border-[var(--nd-border-strong)] bg-[var(--nd-bg)] text-xs text-[var(--nd-fg)] placeholder:text-[var(--nd-fg-subtle)] focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
                  />
                  <input
                    type="number"
                    min={3}
                    max={20}
                    value={newSteps}
                    onChange={(e) => setNewSteps(e.target.value)}
                    aria-label="Total de hitos"
                    className="w-16 h-8 px-2 rounded-md border border-[var(--nd-border-strong)] bg-[var(--nd-bg)] font-mono text-xs text-[var(--nd-fg)] tabular-nums focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
                  />
                </div>
                {formError && (
                  <p className="text-[11px] text-[var(--nd-err)]">{formError}</p>
                )}
                <button
                  type="submit"
                  className="w-full h-8 rounded-md bg-[var(--nd-accent)] text-white text-xs font-semibold hover:brightness-110 transition cursor-pointer"
                >
                  Agregar ruta
                </button>
              </form>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}
