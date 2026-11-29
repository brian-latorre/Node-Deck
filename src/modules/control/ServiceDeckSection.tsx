import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ChevronDown,
  Play,
  Plus,
  RotateCw,
  Square,
  ScrollText,
} from 'lucide-react';
import type { ServiceItem } from '../../types/nodedeck';
import { formatDurationShort } from '../../utils/projectFilter';

interface ServiceDeckSectionProps {
  services: ServiceItem[];
  onControlService: (
    serviceId: string,
    action: 'start' | 'stop' | 'restart'
  ) => void;
  onOpenRegisterModal: () => void;
}

export function ServiceDeckSection({
  services,
  onControlService,
  onOpenRegisterModal,
}: ServiceDeckSectionProps) {
  const [expandedLogsId, setExpandedLogsId] = useState<string | null>(null);

  const runningCount = services.filter((s) => s.status === 'RUNNING').length;
  const stoppedCount = services.length - runningCount;

  const statusMeta = (status: ServiceItem['status']) => {
    if (status === 'RUNNING') {
      return {
        label: 'Activo',
        textClass: 'text-[var(--nd-ok)]',
        dotClass: 'bg-[var(--nd-ok)]',
      };
    }
    if (status === 'ERROR') {
      return {
        label: 'Error',
        textClass: 'text-[var(--nd-err)]',
        dotClass: 'bg-[var(--nd-err)]',
      };
    }
    return {
      label: 'Detenido',
      textClass: 'text-[var(--nd-fg-subtle)]',
      dotClass: 'bg-[var(--nd-fg-subtle)]',
    };
  };

  return (
    <section
      aria-label="Servicios locales"
      className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] flex flex-col"
    >
      <div className="px-4 py-3 border-b border-[var(--nd-border)] flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-2.5 min-w-0">
          <h2 className="text-sm font-semibold text-[var(--nd-fg)] whitespace-nowrap">
            Servicios locales
          </h2>
          <span className="text-xs font-mono tabular-nums text-[var(--nd-fg-muted)] whitespace-nowrap">
            {runningCount} {runningCount === 1 ? 'activo' : 'activos'} ·{' '}
            {stoppedCount} {stoppedCount === 1 ? 'detenido' : 'detenidos'}
          </span>
        </div>

        <button
          type="button"
          onClick={onOpenRegisterModal}
          className="h-7 px-2.5 rounded-md border border-[var(--nd-border-strong)] bg-[var(--nd-surface-muted)] hover:bg-[var(--nd-surface-hover)] text-xs font-semibold text-[var(--nd-fg)] flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Registrar script</span>
        </button>
      </div>

      <div className="divide-y divide-[var(--nd-border)]">
        {services.map((service) => {
          const meta = statusMeta(service.status);
          const isRunning = service.status === 'RUNNING';
          const logsOpen = expandedLogsId === service.id;

          return (
            <div key={service.id} className="px-4 py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${meta.dotClass}`}
                      aria-hidden="true"
                    />
                    <span className="text-xs font-semibold text-[var(--nd-fg)] truncate">
                      {service.name}
                    </span>
                    <span
                      className={`text-[11px] font-medium shrink-0 ${meta.textClass}`}
                    >
                      {meta.label}
                    </span>
                    {service.autoStart && (
                      <span className="text-[10.5px] font-mono text-[var(--nd-fg-subtle)] shrink-0">
                        · auto
                      </span>
                    )}
                  </div>

                  <div className="mt-1 flex items-center gap-2 text-[11px] font-mono tabular-nums text-[var(--nd-fg-muted)] flex-wrap">
                    <span>CPU {service.cpuPercent.toFixed(1)}%</span>
                    <span aria-hidden="true">·</span>
                    <span>RAM {service.ramMb} MB</span>
                    {service.pid !== null && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>PID {service.pid}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatDurationShort(service.uptimeSeconds)}</span>
                      </>
                    )}
                  </div>
                </div>

                {/* Action buttons */}
                <div className="flex items-center gap-1 shrink-0">
                  {!isRunning ? (
                    <button
                      type="button"
                      onClick={() => onControlService(service.id, 'start')}
                      aria-label={`Iniciar ${service.name}`}
                      title={`Iniciar ${service.name}`}
                      className="h-7 px-2.5 rounded-md bg-[var(--nd-accent)] text-white text-[11px] font-semibold flex items-center gap-1 hover:brightness-110 transition cursor-pointer whitespace-nowrap"
                    >
                      <Play className="w-3 h-3" />
                      <span>Iniciar</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => onControlService(service.id, 'restart')}
                        aria-label={`Reiniciar ${service.name}`}
                        title={`Reiniciar ${service.name}`}
                        className="w-7 h-7 rounded-md border border-[var(--nd-border)] text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onControlService(service.id, 'stop')}
                        aria-label={`Detener ${service.name}`}
                        title={`Detener ${service.name}`}
                        className="h-7 px-2 rounded-md border border-[var(--nd-border)] text-[var(--nd-fg-muted)] hover:text-[var(--nd-err)] hover:border-red-500/40 text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Square className="w-2.5 h-2.5" />
                        <span>Detener</span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      setExpandedLogsId(logsOpen ? null : service.id)
                    }
                    aria-expanded={logsOpen}
                    aria-label={`Ver logs de ${service.name}`}
                    title="Abrir o cerrar vista previa de logs"
                    className={`h-7 px-2 rounded-md border text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                      logsOpen
                        ? 'border-[var(--nd-accent)] bg-[var(--nd-accent-soft)] text-[var(--nd-fg)]'
                        : 'border-[var(--nd-border)] text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)]'
                    }`}
                  >
                    <ScrollText className="w-3 h-3" />
                    <span>Logs</span>
                    <ChevronDown
                      className={`w-3 h-3 transition-transform ${
                        logsOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                </div>
              </div>

              <AnimatePresence initial={false}>
                {logsOpen && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                    className="overflow-hidden"
                  >
                    <div className="mt-2.5 p-2.5 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-bg)] space-y-1">
                      <div className="flex items-center justify-between text-[10.5px] font-mono text-[var(--nd-fg-subtle)] pb-1 border-b border-[var(--nd-border)]">
                        <span className="truncate">{service.command}</span>
                        <span className="shrink-0 ml-2 truncate max-w-[190px]">
                          {service.cwd}
                        </span>
                      </div>
                      <div className="space-y-0.5 font-mono text-[11px] text-[var(--nd-fg-muted)] select-text">
                        {service.logs.map((line, idx) => (
                          <div key={`${service.id}-log-${idx}`} className="leading-snug">
                            {line}
                          </div>
                        ))}
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </div>
    </section>
  );
}
