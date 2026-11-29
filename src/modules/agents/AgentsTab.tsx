import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CheckCircle2,
  ChevronDown,
  Clock,
  Cpu,
  FileCode2,
  GitFork,
  Play,
  ShieldCheck,
  AlertTriangle,
  Info,
} from 'lucide-react';
import type {
  AgentOrchestrationState,
  ConnectionMode,
  SubagentStatus,
} from '../../types/nodedeck';
import { DotProgressBar } from '../../components/charts/DotProgressBar';
import {
  formatDurationShort,
  formatTokenCompact,
} from '../../utils/projectFilter';

interface AgentsTabProps {
  agents: AgentOrchestrationState;
  connectionMode: ConnectionMode;
  isSimulating: boolean;
  onSimulateRun: () => void;
}

function subagentStatusLabel(status: SubagentStatus): {
  label: string;
  tone: 'accent' | 'ok' | 'warn';
  textClass: string;
} {
  if (status === 'completed') {
    return {
      label: 'Completado',
      tone: 'ok',
      textClass: 'text-[var(--nd-ok)]',
    };
  }
  if (status === 'verifying') {
    return {
      label: 'Verificando',
      tone: 'warn',
      textClass: 'text-[var(--nd-warn)]',
    };
  }
  if (status === 'running') {
    return {
      label: 'En curso',
      tone: 'accent',
      textClass: 'text-[var(--nd-accent)]',
    };
  }
  return {
    label: 'En espera',
    tone: 'accent',
    textClass: 'text-[var(--nd-fg-subtle)]',
  };
}

export function AgentsTab({
  agents,
  connectionMode,
  isSimulating,
  onSimulateRun,
}: AgentsTabProps) {
  const [advisorExpanded, setAdvisorExpanded] = useState(true);

  const sessionStatusText =
    agents.status === 'running'
      ? 'Ejecutando'
      : agents.status === 'completed'
        ? 'Completada'
        : 'Inactiva';

  return (
    <div className="space-y-4">
      {/* Node-Flow Canvas Container */}
      <section
        aria-label="Flujo de orquestación de agentes"
        className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] p-5"
      >
        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="flex items-baseline gap-2.5">
            <h2 className="text-sm font-semibold text-[var(--nd-fg)]">
              Orquestador multiagente
            </h2>
            <span className="font-mono text-xs text-[var(--nd-fg-muted)]">
              {agents.sessionId} · {sessionStatusText}
            </span>
          </div>

          {connectionMode === 'mock' && (
            <button
              type="button"
              onClick={onSimulateRun}
              disabled={isSimulating}
              className="h-8 px-3.5 rounded-lg bg-[var(--nd-accent)] text-white text-xs font-semibold flex items-center gap-1.5 hover:brightness-110 disabled:opacity-55 transition cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
            >
              <Play className="w-3.5 h-3.5" />
              <span>
                {isSimulating ? 'Simulando sesión...' : 'Simular ejecución'}
              </span>
            </button>
          )}
        </div>

        {/* Layer 1: Top Orchestrator Node */}
        <div className="flex justify-center">
          <motion.div
            layout
            transition={{ type: 'spring', stiffness: 380, damping: 28 }}
            className="w-full max-w-2xl rounded-xl border border-[var(--nd-border-strong)] bg-[var(--nd-bg)] p-4"
          >
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[var(--nd-accent-soft)] text-[var(--nd-accent)] flex items-center justify-center shrink-0">
                  <Cpu className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-[var(--nd-fg)]">
                      Sesión principal
                    </span>
                    <span className="font-mono text-[11px] text-[var(--nd-fg-muted)]">
                      {agents.model}
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--nd-fg-muted)]">
                    Esfuerzo: {agents.effortLevel} · {agents.activeAgentsCount}{' '}
                    ramas activas
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-4 text-xs font-mono tabular-nums text-[var(--nd-fg-muted)]">
                <div className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[var(--nd-fg-subtle)]" />
                  <span>{formatDurationShort(agents.elapsedSeconds)}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <FileCode2 className="w-3.5 h-3.5 text-[var(--nd-fg-subtle)]" />
                  <span>{agents.filesTouched} archivos</span>
                </div>
              </div>
            </div>
          </motion.div>
        </div>

        {/* Connector: Orchestrator -> Routing */}
        <div className="flex justify-center" aria-hidden="true">
          <svg width="24" height="26" viewBox="0 0 24 26" fill="none">
            <line
              x1="12"
              y1="0"
              x2="12"
              y2="22"
              stroke="var(--nd-border-strong)"
              strokeWidth="1.5"
              strokeDasharray={agents.status === 'running' ? '3 3' : undefined}
            />
            <circle cx="12" cy="23" r="2.5" fill="var(--nd-accent)" />
          </svg>
        </div>

        {/* Layer 2: Decision / Routing Node */}
        <div className="flex justify-center">
          <motion.div
            layout
            transition={{ type: 'spring', stiffness: 380, damping: 28 }}
            className="w-full max-w-xl rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-4 py-3 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <GitFork className="w-4 h-4 text-[var(--nd-accent)] shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--nd-fg)] truncate">
                  {agents.routing.summary}
                </div>
                <div className="text-[11px] text-[var(--nd-fg-muted)] truncate">
                  {agents.routing.strategy}
                </div>
              </div>
            </div>
            <span className="font-mono text-[11px] tabular-nums text-[var(--nd-fg-subtle)] shrink-0">
              {agents.routing.updatedAt}
            </span>
          </motion.div>
        </div>

        {/* Vector Branch Connectors to 3 Subagents */}
        <div className="hidden md:block" aria-hidden="true">
          <svg
            viewBox="0 0 900 34"
            className="w-full h-[34px] overflow-visible"
            preserveAspectRatio="none"
          >
            <path
              d="M 450 0 L 450 16 L 150 16 L 150 34"
              fill="none"
              stroke="var(--nd-border-strong)"
              strokeWidth="1.5"
            />
            <path
              d="M 450 0 L 450 34"
              fill="none"
              stroke="var(--nd-border-strong)"
              strokeWidth="1.5"
            />
            <path
              d="M 450 0 L 450 16 L 750 16 L 750 34"
              fill="none"
              stroke="var(--nd-border-strong)"
              strokeWidth="1.5"
            />
            <circle cx="150" cy="32" r="3" fill="var(--nd-accent)" />
            <circle cx="450" cy="32" r="3" fill="var(--nd-accent)" />
            <circle cx="750" cy="32" r="3" fill="var(--nd-accent)" />
          </svg>
        </div>

        {/* Layer 3: Parallel Subagent Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-3 md:mt-0">
          {agents.subagents.map((sub) => {
            const meta = subagentStatusLabel(sub.status);
            const isActiveNow =
              sub.status === 'running' || sub.status === 'verifying';

            return (
              <motion.article
                key={sub.id}
                layout
                transition={{ type: 'spring', stiffness: 380, damping: 28 }}
                className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-bg)] p-3.5 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          sub.status === 'completed'
                            ? 'bg-[var(--nd-ok)]'
                            : sub.status === 'verifying'
                              ? 'bg-[var(--nd-warn)] animate-pulse'
                              : isActiveNow
                                ? 'bg-[var(--nd-accent)] animate-pulse'
                                : 'bg-[var(--nd-fg-subtle)]'
                        }`}
                        aria-hidden="true"
                      />
                      <h3 className="text-xs font-semibold text-[var(--nd-fg)] truncate">
                        {sub.name}
                      </h3>
                    </div>
                    <span
                      className={`text-[11px] font-medium shrink-0 ${meta.textClass}`}
                    >
                      {meta.label}
                    </span>
                  </div>

                  <p className="text-[11.5px] text-[var(--nd-fg-muted)] leading-snug">
                    {sub.role}
                  </p>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <DotProgressBar
                      percent={sub.progress}
                      dots={14}
                      tone={meta.tone}
                      compact
                    />
                    <span className="font-mono text-[11px] font-semibold tabular-nums text-[var(--nd-fg)]">
                      {sub.progress}%
                    </span>
                  </div>

                  <div className="pt-2 border-t border-[var(--nd-border)] flex items-center justify-between gap-2 text-[10.5px] font-mono text-[var(--nd-fg-muted)]">
                    <span className="truncate" title={sub.currentTarget}>
                      {sub.currentTarget}
                    </span>
                    <span className="tabular-nums shrink-0">
                      {formatTokenCompact(sub.tokens)} tok
                    </span>
                  </div>
                </div>
              </motion.article>
            );
          })}
        </div>
      </section>

      {/* Bottom Split: Collapsible Advisor Feed + Structured Event Timeline */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Advisor / Verification Feed */}
        <section
          aria-label="Asesor y verificación"
          className="lg:col-span-5 rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] overflow-hidden"
        >
          <button
            type="button"
            onClick={() => setAdvisorExpanded((prev) => !prev)}
            aria-expanded={advisorExpanded}
            className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-[var(--nd-surface-muted)] transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[var(--nd-accent)]" />
              <span className="text-xs font-semibold text-[var(--nd-fg)]">
                Asesor y verificación
              </span>
              <span className="font-mono text-[11px] tabular-nums text-[var(--nd-fg-muted)]">
                {agents.advisorFeed.length}
              </span>
            </div>
            <ChevronDown
              className={`w-4 h-4 text-[var(--nd-fg-muted)] transition-transform ${
                advisorExpanded ? 'rotate-180' : ''
              }`}
            />
          </button>

          <AnimatePresence initial={false}>
            {advisorExpanded && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                className="overflow-hidden border-t border-[var(--nd-border)] divide-y divide-[var(--nd-border)]"
              >
                {agents.advisorFeed.slice(0, 10).map((note) => (
                  <div key={note.id} className="px-4 py-2.5 flex gap-2.5">
                    {note.severity === 'ok' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[var(--nd-ok)] shrink-0 mt-0.5" />
                    ) : note.severity === 'warn' ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-[var(--nd-warn)] shrink-0 mt-0.5" />
                    ) : (
                      <Info className="w-3.5 h-3.5 text-[var(--nd-accent)] shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-xs font-semibold text-[var(--nd-fg)]">
                          {note.title}
                        </span>
                        <span className="font-mono text-[10px] tabular-nums text-[var(--nd-fg-subtle)] shrink-0">
                          {note.timestamp}
                        </span>
                      </div>
                      <p className="text-[11.5px] text-[var(--nd-fg-muted)] leading-snug mt-0.5">
                        {note.detail}
                      </p>
                    </div>
                  </div>
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        {/* Structured Event Timeline */}
        <section
          aria-label="Línea de eventos"
          className="lg:col-span-7 rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-[var(--nd-border)] flex items-center justify-between">
            <h3 className="text-xs font-semibold text-[var(--nd-fg)]">
              Línea de eventos
            </h3>
            <span className="font-mono text-[11px] tabular-nums text-[var(--nd-fg-muted)]">
              {agents.timeline.length} registros
            </span>
          </div>

          <ol className="divide-y divide-[var(--nd-border)]">
            {agents.timeline.slice(0, 25).map((event) => (
              <li
                key={event.id}
                className="px-4 py-2.5 flex items-baseline justify-between gap-3 text-xs"
              >
                <div className="flex items-baseline gap-2.5 min-w-0">
                  <span className="font-mono text-[11px] tabular-nums text-[var(--nd-fg-subtle)] shrink-0">
                    {event.timestamp}
                  </span>
                  <span className="font-semibold text-[var(--nd-fg)] shrink-0">
                    {event.actor}
                  </span>
                  <span className="text-[var(--nd-fg-muted)] truncate">
                    {event.action}
                  </span>
                </div>
                {event.filePath && (
                  <span
                    className="font-mono text-[10.5px] text-[var(--nd-accent)] truncate max-w-[230px] shrink-0"
                    title={event.filePath}
                  >
                    {event.filePath}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}
