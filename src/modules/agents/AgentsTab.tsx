import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Cpu,
  FileCode2,
  GitFork,
  Info,
  Play,
  Settings,
  ShieldCheck,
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
  onOpenSettings: () => void;
}

function subagentStatusLabel(status: SubagentStatus): {
  label: string;
  tone: 'accent' | 'ok' | 'warn';
  textClass: string;
} {
  if (status === 'completed') {
    return {
      label: 'Listo',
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
      label: 'Activo',
      tone: 'accent',
      textClass: 'text-[var(--nd-accent)]',
    };
  }
  return {
    label: 'Espera',
    tone: 'accent',
    textClass: 'text-[var(--nd-fg-subtle)]',
  };
}

export function AgentsTab({
  agents,
  connectionMode,
  isSimulating,
  onSimulateRun,
  onOpenSettings,
}: AgentsTabProps) {
  const [advisorExpanded, setAdvisorExpanded] = useState(true);
  const isRunning = agents.status === 'running';
  const hasSubagents = agents.subagents.length > 0;

  const sessionStatusText =
    agents.status === 'running'
      ? 'Activo'
      : agents.status === 'completed'
        ? 'Completado'
        : 'En espera';

  return (
    <div className="space-y-4">
      {/* Node-Flow Canvas Container */}
      <section
        aria-label="Monitor de agentes"
        className="rounded-2xl border border-[var(--nd-border)] bg-[var(--nd-surface)] p-5"
      >
        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="flex items-baseline gap-2.5">
            <h2 className="text-sm font-semibold text-[var(--nd-fg)]">
              Agentes y procesos MCP
            </h2>
            <span className="font-mono text-xs text-[var(--nd-fg-muted)]">
              {sessionStatusText} · {agents.activeAgentsCount} activos
            </span>
          </div>

          {connectionMode === 'mock' && (
            <button
              type="button"
              onClick={onSimulateRun}
              disabled={isSimulating}
              className="h-8 px-4 rounded-full nd-cta-gradient text-xs font-semibold flex items-center gap-1.5 disabled:opacity-55 transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{isSimulating ? 'Simulando...' : 'Simular flujo'}</span>
            </button>
          )}
        </div>

        {!hasSubagents ? (
          /* Clean minimal idle state with monitored paths & patterns */
          <div className="rounded-2xl border border-[var(--nd-border)] bg-[var(--nd-bg)] p-6 space-y-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-2xl bg-[var(--nd-accent-soft)] text-[var(--nd-accent)] flex items-center justify-center shrink-0">
                  <Cpu className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-[var(--nd-fg)]">
                    Sin procesos de IA ni MCP activos
                  </h3>
                  <p className="text-[11px] font-mono text-[var(--nd-fg-subtle)]">
                    Monitor pasivo psutil + watchdog
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={onOpenSettings}
                className="h-7 px-3 rounded-full border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] hover:bg-[var(--nd-surface-muted)] text-xs font-medium text-[var(--nd-fg)] flex items-center gap-1.5 cursor-pointer"
              >
                <Settings className="w-3.5 h-3.5 text-[var(--nd-accent)]" />
                <span>Ajustes</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-[var(--nd-border)]">
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-[var(--nd-fg-muted)]">
                  Patrones vigilados
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {(
                    agents.monitoredPatterns ?? [
                      'claude',
                      'codex',
                      'cursor',
                      'antigravity',
                      'fastmcp',
                      'blender-mcp',
                    ]
                  ).map((pattern) => (
                    <span
                      key={pattern}
                      className="px-2.5 py-0.5 rounded-full border border-[var(--nd-border)] bg-[var(--nd-surface)] font-mono text-[10.5px] text-[var(--nd-fg-muted)]"
                    >
                      {pattern}
                    </span>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-[var(--nd-fg-muted)]">
                  Rutas observadas
                </div>
                <div className="space-y-1 font-mono text-[10.5px] text-[var(--nd-fg-subtle)]">
                  {(agents.monitoredPaths && agents.monitoredPaths.length > 0
                    ? agents.monitoredPaths
                    : ['Configura rutas en Ajustes']
                  ).map((path) => (
                    <div key={path} className="truncate" title={path}>
                      {path}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Layer 1: Top Orchestrator Node */}
            <div className="flex justify-center">
              <motion.div
                layout
                transition={{ type: 'spring', stiffness: 380, damping: 28 }}
                className="w-full max-w-2xl rounded-2xl border border-[var(--nd-border-strong)] bg-[var(--nd-bg)] p-4"
              >
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-[var(--nd-accent-soft)] text-[var(--nd-accent)] flex items-center justify-center shrink-0">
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
                        {agents.activeAgentsCount} procesos · {agents.effortLevel}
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

            {/* Curved Connector: Orchestrator -> Routing */}
            <div className="flex justify-center" aria-hidden="true">
              <svg width="24" height="28" viewBox="0 0 24 28" fill="none">
                <defs>
                  <linearGradient
                    id="nd-flow-vert"
                    x1="12"
                    y1="0"
                    x2="12"
                    y2="26"
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop offset="0%" stopColor="var(--nd-accent)" />
                    <stop offset="100%" stopColor="var(--nd-accent-rose)" />
                  </linearGradient>
                </defs>
                <path
                  d="M 12 0 L 12 24"
                  stroke={
                    isRunning ? 'url(#nd-flow-vert)' : 'var(--nd-border-strong)'
                  }
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  className={isRunning ? 'animate-pulse' : undefined}
                />
                <circle
                  cx="12"
                  cy="24"
                  r="2.5"
                  fill={
                    isRunning ? 'var(--nd-accent-rose)' : 'var(--nd-border-strong)'
                  }
                />
              </svg>
            </div>

            {/* Layer 2: Routing Node */}
            <div className="flex justify-center">
              <motion.div
                layout
                transition={{ type: 'spring', stiffness: 380, damping: 28 }}
                className="w-full max-w-xl rounded-2xl border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-4 py-3 flex items-center justify-between gap-3"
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

            {/* Smooth Curved SVG Bezier Connectors */}
            <div className="hidden md:block" aria-hidden="true">
              <svg
                viewBox="0 0 900 40"
                className="w-full h-[40px] overflow-visible"
                preserveAspectRatio="none"
              >
                <defs>
                  <linearGradient
                    id="nd-bezier-grad"
                    x1="0%"
                    y1="0%"
                    x2="100%"
                    y2="100%"
                  >
                    <stop offset="0%" stopColor="var(--nd-accent)" />
                    <stop offset="100%" stopColor="var(--nd-accent-rose)" />
                  </linearGradient>
                </defs>
                <path
                  d="M 450 0 C 450 24, 150 12, 150 38"
                  fill="none"
                  stroke={
                    isRunning ? 'url(#nd-bezier-grad)' : 'var(--nd-border-strong)'
                  }
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  className={isRunning ? 'animate-pulse' : undefined}
                />
                <path
                  d="M 450 0 C 450 16, 450 24, 450 38"
                  fill="none"
                  stroke={
                    isRunning ? 'url(#nd-bezier-grad)' : 'var(--nd-border-strong)'
                  }
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  className={isRunning ? 'animate-pulse' : undefined}
                />
                <path
                  d="M 450 0 C 450 24, 750 12, 750 38"
                  fill="none"
                  stroke={
                    isRunning ? 'url(#nd-bezier-grad)' : 'var(--nd-border-strong)'
                  }
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  className={isRunning ? 'animate-pulse' : undefined}
                />
                <circle
                  cx="150"
                  cy="38"
                  r="3"
                  fill={isRunning ? 'var(--nd-accent)' : 'var(--nd-border-strong)'}
                />
                <circle
                  cx="450"
                  cy="38"
                  r="3"
                  fill={
                    isRunning ? 'var(--nd-accent-rose)' : 'var(--nd-border-strong)'
                  }
                />
                <circle
                  cx="750"
                  cy="38"
                  r="3"
                  fill={isRunning ? 'var(--nd-accent)' : 'var(--nd-border-strong)'}
                />
              </svg>
            </div>

            {/* Layer 3: Process / Subagent Cards */}
            <div
              className={`grid grid-cols-1 gap-3 mt-3 md:mt-0 ${
                agents.subagents.length === 1
                  ? 'md:grid-cols-1 max-w-md mx-auto'
                  : agents.subagents.length === 2
                    ? 'md:grid-cols-2'
                    : 'md:grid-cols-3'
              }`}
            >
              {agents.subagents.map((sub) => {
                const meta = subagentStatusLabel(sub.status);
                const isActiveNow =
                  sub.status === 'running' || sub.status === 'verifying';
                const hasSubprocesses =
                  typeof sub.subprocessCount === 'number' && sub.subprocessCount > 1;

                return (
                  <motion.article
                    key={sub.id}
                    layout
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="rounded-2xl border border-[var(--nd-border)] bg-[var(--nd-bg)] p-3.5 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              sub.status === 'completed'
                                ? 'bg-[var(--status-ok)]'
                                : sub.status === 'verifying'
                                  ? 'bg-[var(--status-warn)] animate-pulse'
                                  : isActiveNow
                                    ? 'bg-[var(--nd-accent-rose)] animate-pulse'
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

                      <p className="text-[11px] text-[var(--nd-fg-muted)] leading-snug">
                        {hasSubprocesses
                          ? `${sub.subprocessCount} subprocesos · ${sub.ramMb ?? 0} MB`
                          : sub.role}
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
                          {sub.pid
                            ? `PID ${sub.pid} · ${sub.ramMb ?? 0} MB`
                            : sub.currentTarget}
                        </span>
                        <span className="tabular-nums shrink-0">
                          {sub.elapsedSeconds !== undefined
                            ? formatDurationShort(sub.elapsedSeconds)
                            : `${formatTokenCompact(sub.tokens)} tok`}
                        </span>
                      </div>
                    </div>
                  </motion.article>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* Bottom Split: Advisor + Event Timeline */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <section
          aria-label="Verificación"
          className="lg:col-span-5 rounded-2xl border border-[var(--nd-border)] bg-[var(--nd-surface)] overflow-hidden"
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
                Estado y alertas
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
                {agents.advisorFeed.length === 0 ? (
                  <div className="px-4 py-5 text-xs text-[var(--nd-fg-subtle)]">
                    Sin alertas recientes.
                  </div>
                ) : (
                  agents.advisorFeed.slice(0, 10).map((note) => (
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
                        <p className="text-[11px] text-[var(--nd-fg-muted)] leading-snug mt-0.5">
                          {note.detail}
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        <section
          aria-label="Actividad reciente"
          className="lg:col-span-7 rounded-2xl border border-[var(--nd-border)] bg-[var(--nd-surface)] overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-[var(--nd-border)] flex items-center justify-between">
            <h3 className="text-xs font-semibold text-[var(--nd-fg)]">
              Actividad reciente
            </h3>
            <span className="font-mono text-[11px] tabular-nums text-[var(--nd-fg-muted)]">
              {agents.timeline.length}
            </span>
          </div>

          {agents.timeline.length === 0 ? (
            <div className="px-4 py-5 text-xs text-[var(--nd-fg-subtle)]">
              Sin eventos registrados.
            </div>
          ) : (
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
          )}
        </section>
      </div>
    </div>
  );
}
