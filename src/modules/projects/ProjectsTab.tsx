import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  BookmarkCheck,
  Check,
  Code2,
  Copy,
  FolderOpen,
  GitBranch,
  Play,
  RefreshCw,
  Search,
  Terminal,
} from 'lucide-react';
import type {
  ProjectActionType,
  ProjectEntry,
  TechStackTag,
} from '../../types/nodedeck';
import {
  filterProjects,
  groupProjectsByRoot,
  type ProjectEnvFilter,
} from '../../utils/projectFilter';
import { TextInput } from '../../components/ui/TextInput';

interface ProjectsTabProps {
  projects: ProjectEntry[];
  onProjectAction: (projectId: string, action: ProjectActionType) => void;
  onCopyProjectContext: (projectId: string) => Promise<void>;
  onCreateProjectCheckpoint: (projectId: string) => Promise<void>;
  onRescanProjects?: () => Promise<void>;
}

const ALL_ENV_OPTIONS: Array<{ id: ProjectEnvFilter; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'mcps', label: 'MCPs' },
  { id: 'ai-dev', label: 'AI Dev' },
  { id: 'development', label: 'Development' },
];

const ALL_STACK_OPTIONS: TechStackTag[] = [
  'MCP',
  'Python',
  'Node/TS',
  'React',
  'FastAPI',
  'Docker',
  'Minecraft/Packwiz',
];

export function ProjectsTab({
  projects,
  onProjectAction,
  onCopyProjectContext,
  onCreateProjectCheckpoint,
  onRescanProjects,
}: ProjectsTabProps) {
  const [envFilter, setEnvFilter] = useState<ProjectEnvFilter>('all');
  const [stackFilter, setStackFilter] = useState<TechStackTag | 'all'>('all');
  const [query, setQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [checkpointingId, setCheckpointingId] = useState<string | null>(null);
  const [rescanning, setRescanning] = useState(false);

  // Smart dynamic filters: only show env/stack pills matching >= 1 project
  const availableEnvs = useMemo(() => {
    const counts = {
      mcps: projects.filter((p) => p.environment === 'mcps').length,
      development: projects.filter((p) => p.environment === 'development').length,
      'ai-dev': projects.filter((p) => p.environment === 'ai-dev').length,
    };
    const active = ALL_ENV_OPTIONS.filter(
      (opt) => opt.id === 'all' || counts[opt.id] > 0
    );
    return active.length > 2 ? active : [];
  }, [projects]);

  const availableStacks = useMemo(() => {
    const present = new Set<TechStackTag>();
    for (const p of projects) {
      for (const s of p.stack) present.add(s);
    }
    return ALL_STACK_OPTIONS.filter((s) => present.has(s));
  }, [projects]);

  const isCompactMode = projects.length < 8;

  const filtered = useMemo(
    () =>
      filterProjects(projects, {
        environment: envFilter,
        stack: stackFilter,
        query,
      }),
    [projects, envFilter, stackFilter, query]
  );

  const grouped = useMemo(() => groupProjectsByRoot(filtered), [filtered]);

  const hasActiveFilters =
    envFilter !== 'all' || stackFilter !== 'all' || query.trim().length > 0;

  const resetFilters = () => {
    setEnvFilter('all');
    setStackFilter('all');
    setQuery('');
  };

  const handleCopyContextClick = async (projectId: string) => {
    await onCopyProjectContext(projectId);
    setCopiedId(projectId);
    setTimeout(() => {
      setCopiedId((prev) => (prev === projectId ? null : prev));
    }, 1600);
  };

  const handleCheckpointClick = async (projectId: string) => {
    if (checkpointingId === projectId) return;
    setCheckpointingId(projectId);
    try {
      await onCreateProjectCheckpoint(projectId);
    } finally {
      setCheckpointingId(null);
    }
  };

  const handleRescanClick = async () => {
    if (!onRescanProjects || rescanning) return;
    setRescanning(true);
    try {
      await onRescanProjects();
    } finally {
      setRescanning(false);
    }
  };

  const renderGroup = (
    key: string,
    title: string,
    rootPath: string,
    items: ProjectEntry[]
  ) => {
    if (items.length === 0) return null;

    return (
      <section key={key} className="space-y-2.5" aria-label={title}>
        <div className="flex items-baseline justify-between gap-3">
          <div className="flex items-baseline gap-2.5 min-w-0">
            <h2 className="text-xs font-semibold text-[var(--nd-fg)] whitespace-nowrap">
              {title}
            </h2>
            <span className="font-mono text-[10.5px] text-[var(--nd-fg-subtle)] truncate">
              {rootPath}
            </span>
          </div>
          <span className="font-mono text-[11px] tabular-nums text-[var(--nd-fg-muted)] shrink-0">
            {items.length}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {items.map((project) => {
            const isCopied = copiedId === project.id;
            const isCheckpointing = checkpointingId === project.id;

            return (
              <article
                key={project.id}
                className="rounded-2xl border border-[var(--nd-border)] bg-[var(--nd-surface)] p-3.5 flex flex-col justify-between gap-2.5 hover:border-[var(--nd-border-strong)] transition-colors"
              >
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-xs font-semibold text-[var(--nd-fg)] truncate">
                        {project.name}
                      </h3>
                      <div className="mt-0.5 text-[11px] text-[var(--nd-fg-muted)] flex items-center gap-1.5 flex-wrap">
                        {project.stack.map((tech, idx) => (
                          <span
                            key={tech}
                            className="inline-flex items-center gap-1.5"
                          >
                            {idx > 0 && <span aria-hidden="true">·</span>}
                            <span>{tech}</span>
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {project.activePort !== null && (
                        <span className="font-mono text-[11px] font-semibold tabular-nums text-[var(--status-ok)]">
                          :{project.activePort}
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleCopyContextClick(project.id)}
                        title="Copiar contexto Markdown mínimo para IA"
                        aria-label={`Copiar contexto de ${project.name}`}
                        className="h-6 px-2 rounded-full border border-[var(--nd-border)] bg-[var(--nd-bg)] hover:border-[var(--nd-accent-border)] text-[10.5px] font-medium text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {isCopied ? (
                          <>
                            <Check className="w-3 h-3 text-[var(--status-ok)]" />
                            <span>Copiado</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3 text-[var(--nd-accent)]" />
                            <span>Contexto</span>
                          </>
                        )}
                      </button>

                      {project.dirtyFiles > 0 && (
                        <button
                          type="button"
                          disabled={isCheckpointing}
                          onClick={() => void handleCheckpointClick(project.id)}
                          title="Crear checkpoint Git (stash push + apply)"
                          aria-label={`Crear checkpoint Git en ${project.name}`}
                          className="h-6 px-2 rounded-full border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] hover:brightness-110 disabled:opacity-50 text-[10.5px] font-medium text-[var(--status-warn)] flex items-center gap-1 transition cursor-pointer whitespace-nowrap"
                        >
                          <BookmarkCheck className="w-3 h-3" />
                          <span>{isCheckpointing ? '...' : 'Checkpoint'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[var(--nd-fg-muted)] pt-1.5 border-t border-[var(--nd-border)]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <GitBranch className="w-3 h-3 shrink-0 text-[var(--nd-fg-subtle)]" />
                      <span className="truncate">{project.gitBranch}</span>
                      {project.dirtyFiles > 0 ? (
                        <span className="text-[var(--status-warn)] shrink-0 tabular-nums">
                          · {project.dirtyFiles} mod
                        </span>
                      ) : (
                        <span className="text-[var(--nd-fg-subtle)] shrink-0">
                          · limpio
                        </span>
                      )}
                    </div>
                    <span className="text-[var(--nd-fg-subtle)] shrink-0 whitespace-nowrap">
                      {project.lastModifiedLabel}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 pt-0.5">
                  <button
                    type="button"
                    onClick={() => onProjectAction(project.id, 'open-folder')}
                    aria-label={`Abrir carpeta de ${project.name}`}
                    className="flex-1 h-7 px-2 rounded-full border border-[var(--nd-border)] bg-[var(--nd-bg)] hover:bg-[var(--nd-surface-muted)] text-[11px] font-medium text-[var(--nd-fg)] flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <FolderOpen className="w-3 h-3 text-[var(--nd-fg-muted)]" />
                    <span>Carpeta</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onProjectAction(project.id, 'terminal')}
                    aria-label={`Abrir terminal en ${project.name}`}
                    className="flex-1 h-7 px-2 rounded-full border border-[var(--nd-border)] bg-[var(--nd-bg)] hover:bg-[var(--nd-surface-muted)] text-[11px] font-medium text-[var(--nd-fg)] flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Terminal className="w-3 h-3 text-[var(--nd-fg-muted)]" />
                    <span>Terminal</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onProjectAction(project.id, 'ide')}
                    aria-label={`Abrir IDE para ${project.name}`}
                    className="flex-1 h-7 px-2 rounded-full border border-[var(--nd-border)] bg-[var(--nd-bg)] hover:bg-[var(--nd-surface-muted)] text-[11px] font-medium text-[var(--nd-fg)] flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Code2 className="w-3 h-3 text-[var(--nd-fg-muted)]" />
                    <span>IDE</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onProjectAction(project.id, 'run-dev')}
                    aria-label={`Ejecutar ${project.name}`}
                    className="flex-1 h-7 px-2 rounded-full border border-[var(--nd-accent-border)] bg-[var(--nd-accent-soft)] hover:bg-[var(--nd-accent)] text-[var(--nd-accent)] hover:text-[var(--nd-cta-fg)] text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Play className="w-3 h-3" />
                    <span>Run</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    );
  };

  return (
    <div className="space-y-4">
      {/* Smart Compact Filter Toolbar */}
      <section
        aria-label="Filtros de proyectos"
        className={`rounded-2xl border border-[var(--nd-border)] bg-[var(--nd-surface)] p-3 ${
          isCompactMode
            ? 'flex items-center justify-between gap-2.5 flex-wrap'
            : 'space-y-2.5'
        }`}
      >
        <div
          className={`flex items-center gap-2 flex-wrap ${
            isCompactMode ? 'flex-1 min-w-[200px]' : 'justify-between'
          }`}
        >
          {availableEnvs.length > 0 && (
            <div className="flex items-center gap-1 p-0.5 rounded-full bg-[var(--nd-bg)] border border-[var(--nd-border)] shrink-0">
              {availableEnvs.map((opt) => {
                const active = envFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setEnvFilter(opt.id)}
                    className={`relative h-7 px-3 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'text-[var(--nd-cta-fg)] font-semibold'
                        : 'text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="nodedeck-proj-env-active"
                        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                        className="absolute inset-0 rounded-full nd-cta-gradient"
                      />
                    )}
                    <span className="relative z-10">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex items-center gap-2 flex-1 min-w-[200px] justify-end">
            <div
              className={
                isCompactMode
                  ? 'flex-1 min-w-[160px] max-w-xs'
                  : 'flex-1 max-w-md'
              }
            >
              <label htmlFor="project-search-input" className="sr-only">
                Buscar proyecto
              </label>
              <TextInput
                id="project-search-input"
                size="sm"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar proyecto o branch..."
                leftIcon={<Search className="w-3.5 h-3.5" />}
                clearable
                onClear={() => setQuery('')}
              />
            </div>

            {onRescanProjects && (
              <button
                type="button"
                onClick={() => void handleRescanClick()}
                disabled={rescanning}
                title="Reescanear repositorios locales (incluye C:\Dev\Tools\MCPs)"
                aria-label="Reescanear repositorios locales"
                className="h-8 px-3 rounded-full border border-[var(--nd-border-strong)] bg-[var(--nd-bg)] hover:bg-[var(--nd-surface-muted)] text-xs font-medium text-[var(--nd-fg)] flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 text-[var(--nd-accent)] ${
                    rescanning ? 'animate-spin' : ''
                  }`}
                />
                <span>{rescanning ? 'Escaneando...' : 'Reescanear'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Dynamic stack pills (only stacks with >= 1 project) */}
        {availableStacks.length > 1 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setStackFilter('all')}
              className={`relative h-7 px-3 rounded-full border text-xs transition-colors cursor-pointer whitespace-nowrap ${
                stackFilter === 'all'
                  ? 'border-[var(--nd-accent)] text-[var(--nd-fg)] font-semibold'
                  : 'border-[var(--nd-border)] bg-[var(--nd-bg)] text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)]'
              }`}
            >
              {stackFilter === 'all' && (
                <motion.span
                  layoutId="nodedeck-proj-stack-active"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  className="absolute inset-0 rounded-full bg-[var(--nd-accent-soft)]"
                />
              )}
              <span className="relative z-10">Stack</span>
            </button>
            {availableStacks.map((tech) => {
              const active = stackFilter === tech;
              return (
                <button
                  key={tech}
                  type="button"
                  onClick={() => setStackFilter(active ? 'all' : tech)}
                  className={`relative h-7 px-3 rounded-full border text-xs transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'border-[var(--nd-accent)] text-[var(--nd-fg)] font-semibold'
                      : 'border-[var(--nd-border)] bg-[var(--nd-bg)] text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="nodedeck-proj-stack-active"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute inset-0 rounded-full bg-[var(--nd-accent-soft)]"
                    />
                  )}
                  <span className="relative z-10">{tech}</span>
                </button>
              );
            })}

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="h-7 px-2.5 rounded-full text-xs font-medium text-[var(--nd-accent)] hover:underline cursor-pointer whitespace-nowrap"
              >
                Limpiar
              </button>
            )}
          </div>
        )}
      </section>

      {/* Results */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-[var(--nd-border)] bg-[var(--nd-surface)] p-8 text-center space-y-3">
          <p className="text-xs text-[var(--nd-fg-muted)]">
            Sin proyectos para este filtro.
          </p>
          <button
            type="button"
            onClick={resetFilters}
            className="h-8 px-4 rounded-full nd-cta-gradient text-xs font-semibold transition cursor-pointer"
          >
            Mostrar todos
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {grouped.map((group) =>
            renderGroup(
              `${group.environment}-${group.rootPath}`,
              group.title,
              group.rootPath,
              group.items
            )
          )}
        </div>
      )}
    </div>
  );
}
