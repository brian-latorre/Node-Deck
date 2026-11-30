import { useState, useRef, useEffect, useMemo } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  EyeOff,
  Flame,
  Pencil,
  Plus,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CareerTrack,
  UpdateCareerTrackPayload,
} from '../../types/nodedeck';
import { DotProgressBar } from '../../components/charts/DotProgressBar';
import { CustomSelect } from '../../components/ui/CustomSelect';
import { NumberStepper } from '../../components/ui/NumberStepper';
import { TextInput } from '../../components/ui/TextInput';

interface CareerRadarStripProps {
  tracks: CareerTrack[];
  activeTrackId: string;
  onSelectTrack: (trackId: string) => void;
  onAdvanceStep: (trackId: string) => void;
  onAddTrack: (name: string, firstMilestone: string, totalSteps: number) => void;
  onUpdateTrack: (trackId: string, patch: UpdateCareerTrackPayload) => void;
  onDeleteTrack: (trackId: string) => void;
  onHideBar: () => void;
}

export function CareerRadarStrip({
  tracks,
  activeTrackId,
  onSelectTrack,
  onAdvanceStep,
  onAddTrack,
  onUpdateTrack,
  onDeleteTrack,
  onHideBar,
}: CareerRadarStripProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editMilestone, setEditMilestone] = useState('');
  const [editTotal, setEditTotal] = useState<number>(8);
  const [editCompleted, setEditCompleted] = useState<number>(0);

  const [newName, setNewName] = useState('');
  const [newMilestone, setNewMilestone] = useState('');
  const [newSteps, setNewSteps] = useState<number>(8);
  const [formError, setFormError] = useState<string | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const trackOptions = useMemo(
    () =>
      tracks.map((track) => ({
        value: track.id,
        label: track.name,
        meta: `${track.completedSteps}/${track.totalSteps}`,
      })),
    [tracks]
  );

  const activeTrack =
    tracks.find((t) => t.id === activeTrackId) ?? tracks[0] ?? null;

  useEffect(() => {
    if (!popoverOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(event.target as Node)
      ) {
        setPopoverOpen(false);
        setEditingId(null);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPopoverOpen(false);
        setEditingId(null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [popoverOpen]);

  const startEdit = (track: CareerTrack) => {
    setEditingId(track.id);
    setEditName(track.name);
    setEditMilestone(track.currentMilestone);
    setEditTotal(track.totalSteps);
    setEditCompleted(track.completedSteps);
  };

  const handleSaveEdit = (trackId: string) => {
    if (!editName.trim()) return;
    onUpdateTrack(trackId, {
      name: editName.trim(),
      currentMilestone: editMilestone.trim(),
      totalSteps: editTotal,
      completedSteps: Math.min(editCompleted, editTotal),
    });
    setEditingId(null);
  };

  const handleCreateTrack = (e: React.FormEvent) => {
    e.preventDefault();
    if (newName.trim().length < 2) {
      setFormError('Nombre requerido.');
      return;
    }
    setFormError(null);
    onAddTrack(newName.trim(), newMilestone.trim(), newSteps);
    setNewName('');
    setNewMilestone('');
    setNewSteps(8);
    setPopoverOpen(false);
  };

  const progressPct =
    activeTrack && activeTrack.totalSteps > 0
      ? (activeTrack.completedSteps / activeTrack.totalSteps) * 100
      : 0;
  const isCompleted =
    activeTrack !== null && activeTrack.completedSteps >= activeTrack.totalSteps;

  return (
    <section
      aria-label="Barra de enfoque"
      className="h-11 shrink-0 px-4 flex items-center justify-between gap-3 border-b border-[var(--nd-border)] bg-[var(--nd-bg)] relative z-30"
    >
      {activeTrack ? (
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="shrink-0">
            <CustomSelect
              id="career-track-select"
              value={activeTrack.id}
              options={trackOptions}
              onChange={onSelectTrack}
              ariaLabel="Ruta activa"
              className="min-w-[168px]"
              menuWidthClass="min-w-[232px]"
              size="sm"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <DotProgressBar
              percent={progressPct}
              dots={10}
              tone={isCompleted ? 'ok' : 'accent'}
              compact
            />
            <span className="font-mono text-[11px] font-medium tabular-nums text-[var(--nd-fg-muted)] whitespace-nowrap">
              {activeTrack.completedSteps}/{activeTrack.totalSteps}
            </span>
          </div>

          <span
            className="h-3.5 w-px bg-[var(--nd-border)] shrink-0 hidden sm:block"
            aria-hidden="true"
          />

          <p
            className="text-xs text-[var(--nd-fg-muted)] truncate min-w-0 hidden sm:block"
            title={activeTrack.currentMilestone}
          >
            {activeTrack.currentMilestone}
          </p>
        </div>
      ) : (
        <div className="flex items-center gap-2.5 text-xs text-[var(--nd-fg-muted)]">
          <span>Sin rutas activas</span>
          <button
            type="button"
            onClick={() => setPopoverOpen(true)}
            className="h-6 px-2.5 rounded-full border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] text-[11px] font-medium text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] cursor-pointer"
          >
            + Nueva ruta
          </button>
        </div>
      )}

      {/* Right controls */}
      <div className="flex items-center gap-2 shrink-0" ref={popoverRef}>
        {activeTrack && (
          <>
            <div
              className="flex items-center gap-1 text-xs font-mono tabular-nums text-[var(--nd-warn)] whitespace-nowrap"
              title="Racha"
            >
              <Flame className="w-3.5 h-3.5" />
              <span>{activeTrack.streakDays}d</span>
            </div>

            <button
              type="button"
              onClick={() => onAdvanceStep(activeTrack.id)}
              disabled={isCompleted}
              className="h-7 px-3 rounded-full nd-cta-gradient text-xs font-semibold flex items-center gap-1 disabled:opacity-45 disabled:cursor-not-allowed transition cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>+1 Hito</span>
            </button>
          </>
        )}

        <button
          type="button"
          onClick={() => setPopoverOpen((prev) => !prev)}
          aria-expanded={popoverOpen}
          aria-label="Gestionar rutas"
          className="h-7 px-2.5 rounded-full border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] text-xs font-medium text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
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
              aria-label="Gestionar rutas"
              className="absolute right-4 top-10 w-96 max-w-[calc(100vw-2rem)] rounded-2xl border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] shadow-xl p-4 z-50"
            >
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-xs font-semibold text-[var(--nd-fg)]">
                  Rutas de enfoque
                </h3>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setPopoverOpen(false);
                      onHideBar();
                    }}
                    title="Ocultar barra de enfoque"
                    className="h-6 px-2 rounded-full border border-[var(--nd-border)] text-[10.5px] font-medium text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] flex items-center gap-1 cursor-pointer"
                  >
                    <EyeOff className="w-3 h-3" />
                    <span>Ocultar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPopoverOpen(false);
                      setEditingId(null);
                    }}
                    aria-label="Cerrar panel de rutas"
                    className="text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] p-1 rounded-full cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {tracks.length > 0 && (
                <div className="space-y-1.5 mb-3.5 max-h-56 overflow-y-auto nd-scroll pr-0.5">
                  {tracks.map((track) => {
                    const isCurrent = activeTrack?.id === track.id;
                    const isEditing = editingId === track.id;

                    if (isEditing) {
                      return (
                        <div
                          key={track.id}
                          className="p-2.5 rounded-xl border border-[var(--nd-accent)] bg-[var(--nd-bg)] space-y-2"
                        >
                          <TextInput
                            size="sm"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            aria-label="Editar nombre de ruta"
                            placeholder="Nombre"
                          />
                          <TextInput
                            size="sm"
                            value={editMilestone}
                            onChange={(e) => setEditMilestone(e.target.value)}
                            aria-label="Editar hito actual"
                            placeholder="Hito actual"
                          />
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 text-[11px] text-[var(--nd-fg-muted)]">
                              <span>Hechos</span>
                              <NumberStepper
                                value={editCompleted}
                                min={0}
                                max={editTotal}
                                onChange={setEditCompleted}
                                ariaLabel="Hitos completados"
                              />
                            </div>
                            <div className="flex items-center gap-1.5 text-[11px] text-[var(--nd-fg-muted)]">
                              <span>Total</span>
                              <NumberStepper
                                value={editTotal}
                                min={1}
                                max={30}
                                onChange={(val) => {
                                  setEditTotal(val);
                                  if (editCompleted > val) setEditCompleted(val);
                                }}
                                ariaLabel="Total de hitos"
                              />
                            </div>
                          </div>
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="h-6 px-2.5 rounded-full border border-[var(--nd-border)] text-[11px] text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] cursor-pointer"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveEdit(track.id)}
                              className="h-6 px-2.5 rounded-full nd-cta-gradient text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <Check className="w-3 h-3" />
                              <span>Guardar</span>
                            </button>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={track.id}
                        className={`px-2.5 py-2 rounded-xl border text-xs transition-colors flex items-center justify-between gap-2 ${
                          isCurrent
                            ? 'border-[var(--nd-accent)] bg-[var(--nd-accent-soft)]'
                            : 'border-[var(--nd-border)] hover:bg-[var(--nd-surface-muted)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onSelectTrack(track.id);
                            setPopoverOpen(false);
                          }}
                          className="flex-1 min-w-0 text-left flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <span className="font-medium truncate text-[var(--nd-fg)]">
                            {track.name}
                          </span>
                          <span className="font-mono text-[11px] tabular-nums text-[var(--nd-fg-muted)] shrink-0">
                            {track.completedSteps}/{track.totalSteps}
                          </span>
                        </button>

                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => startEdit(track)}
                            aria-label={`Editar ruta ${track.name}`}
                            className="p-1 rounded-full text-[var(--nd-fg-subtle)] hover:text-[var(--nd-fg)] cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteTrack(track.id)}
                            aria-label={`Eliminar ruta ${track.name}`}
                            className="p-1 rounded-full text-[var(--nd-fg-subtle)] hover:text-[var(--nd-err)] cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <form
                onSubmit={handleCreateTrack}
                className="pt-3 border-t border-[var(--nd-border)] space-y-2"
              >
                <div className="text-[11px] font-semibold text-[var(--nd-fg)]">
                  Nueva ruta
                </div>
                <TextInput
                  size="sm"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Nombre"
                  aria-label="Nombre de la nueva ruta"
                />
                <div className="flex items-center gap-2">
                  <TextInput
                    size="sm"
                    containerClassName="flex-1"
                    value={newMilestone}
                    onChange={(e) => setNewMilestone(e.target.value)}
                    placeholder="Primer hito"
                    aria-label="Primer hito"
                  />
                  <NumberStepper
                    value={newSteps}
                    min={1}
                    max={30}
                    onChange={setNewSteps}
                    ariaLabel="Total de hitos"
                  />
                </div>
                {formError && (
                  <p className="text-[11px] text-[var(--nd-err)]">{formError}</p>
                )}
                <button
                  type="submit"
                  className="w-full h-8 rounded-full nd-cta-gradient text-xs font-semibold transition cursor-pointer"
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
