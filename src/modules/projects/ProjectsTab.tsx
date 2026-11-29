import { useMemo, useState } from 'react';
import {
  Code2,
  FolderOpen,
  GitBranch,
  Play,
  Search,
  Terminal,
  X,
} from 'lucide-react';
import type {
  ProjectActionType,
  ProjectEntry,
  TechStackTag,
} from '../../types/nodedeck';
import {
  filterProjects,
  type ProjectEnvFilter,
} from '../../utils/projectFilter';

interface ProjectsTabProps {
  projects: ProjectEntry[];
  onProjectAction: (projectId: string, action: ProjectActionType) => void;
}

const ENV_OPTIONS: Array<{ id: ProjectEnvFilter; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'development', label: 'Development' },
  { id: 'ai-dev', label: 'AI Dev' },
];

const STACK_OPTIONS: Array<TechStackTag | 'all'> = [
  'all',
  'Python',
  'React',
  'Minecraft/Packwiz',
  'Docker',
  'FastAPI',
];

export function ProjectsTab({ projects, onProjectAction }: ProjectsTabProps) {
  const [envFilter, setEnvFilter] = useState<ProjectEnvFilter>('all');
  const [stackFilter, setStackFilter] = useState<TechStackTag | 'all'>('all');
  const [query, setQuery] = useState('');

  const filtered = useMemo(
    () =>
      filterProjects(projects, {
        environment: envFilter,
        stack: stackFilter,
        query,
      }),
    [projects, envFilter, stackFilter, query]
  );

  const devGroup = filtered.filter((p) => p.environment === 'development');
  const aiGroup = filtered.filter((p) => p.environment === 'ai-dev');

  const hasActiveFilters =
    envFilter !== 'all' || stackFilter !== 'all' || query.trim().length > 0;

  const resetFilters = () => {
    setEnvFilter('all');
    setStackFilter('all');
    setQuery('');
  };

  const renderGroup = (title: string, rootPath: string, items: ProjectEntry[]) => {
    if (items.length === 0) return null;

    return (
      <section className="space-y-2.5" aria-label={title}>
        <div className="flex items-baseline justify-between gap-3">
          <div className="flex items-baseline gap-2.5 min-w-0">
            <h2 className="text-sm font-semibold text-[var(--nd-fg)] whitespace-nowrap">
              {title}
            </h2>
            <span className="font-mono text-[11px] text-[var(--nd-fg-subtle)] truncate">
              {rootPath}
            </span>
          </div>
          <span className="font-mono text-xs tabular-nums text-[var(--nd-fg-muted)] shrink-0">
            {items.length} proyectos
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {items.map((project) => (
            <article
              key={project.id}
              className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] p-4 flex flex-col justify-between gap-3 hover:border-[var(--nd-border-strong)] transition-colors"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-[var(--nd-fg)] truncate">
                      {project.name}
                    </h3>
                    <div className="mt-0.5 text-xs text-[var(--nd-fg-muted)] flex items-center gap-1.5 flex-wrap">
                      {project.stack.map((tech, idx) => (
                        <span key={tech} className="inline-flex items-center gap-1.5">
                          {idx > 0 && <span aria-hidden="true">·</span>}
                          <span>{tech}</span>
                        </span>
                      ))}
                    </div>
                  </div>

                  {project.activePort !== null && (
                    <span className="font-mono text-[11px] font-semibold tabular-nums text-[var(--nd-ok)] shrink-0">
                      :{project.activePort} activo
                    </span>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 text-[11.5px] font-mono text-[var(--nd-fg-muted)] pt-1 border-t border-[var(--nd-border)]">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <GitBranch className="w-3.5 h-3.5 shrink-0 text-[var(--nd-fg-subtle)]" />
                    <span className="truncate">{project.gitBranch}</span>
                    {project.dirtyFiles > 0 ? (
                      <span className="text-[var(--nd-warn)] shrink-0 tabular-nums">
                        · {project.dirtyFiles} sin commit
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

              <div className="flex items-center gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => onProjectAction(project.id, 'open-folder')}
                  aria-label={`Abrir carpeta de ${project.name}`}
                  className="flex-1 h-7 px-2 rounded-md border border-[var(--nd-border)] bg-[var(--nd-bg)] hover:bg-[var(--nd-surface-muted)] text-[11px] font-medium text-[var(--nd-fg)] flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-[var(--nd-fg-muted)]" />
                  <span>Carpeta</span>
                </button>
                <button
                  type="button"
                  onClick={() => onProjectAction(project.id, 'terminal')}
                  aria-label={`Abrir terminal en ${project.name}`}
                  className="flex-1 h-7 px-2 rounded-md border border-[var(--nd-border)] bg-[var(--nd-bg)] hover:bg-[var(--nd-surface-muted)] text-[11px] font-medium text-[var(--nd-fg)] flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Terminal className="w-3.5 h-3.5 text-[var(--nd-fg-muted)]" />
                  <span>Terminal</span>
                </button>
                <button
                  type="button"
                  onClick={() => onProjectAction(project.id, 'ide')}
                  aria-label={`Abrir IDE para ${project.name}`}
                  className="flex-1 h-7 px-2 rounded-md border border-[var(--nd-border)] bg-[var(--nd-bg)] hover:bg-[var(--nd-surface-muted)] text-[11px] font-medium text-[var(--nd-fg)] flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Code2 className="w-3.5 h-3.5 text-[var(--nd-fg-muted)]" />
                  <span>IDE</span>
                </button>
                <button
                  type="button"
                  onClick={() => onProjectAction(project.id, 'run-dev')}
                  aria-label={`Ejecutar entorno dev de ${project.name}`}
                  className="flex-1 h-7 px-2 rounded-md bg-[var(--nd-accent)] hover:brightness-110 text-[11px] font-semibold text-white flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-3 h-3" />
                  <span>Run Dev</span>
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>
    );
  };

  return (
    <div className="space-y-4">
      {/* Filter Toolbar */}
      <section
        aria-label="Filtros de proyectos"
        className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] p-3.5 space-y-3"
      >
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
          {/* Environment Segmented Filter */}
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[var(--nd-bg)] border border-[var(--nd-border)] shrink-0">
            {ENV_OPTIONS.map((opt) => {
              const active = envFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setEnvFilter(opt.id)}
                  className={`h-7 px-3 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[var(--nd-surface)] text-[var(--nd-fg)] font-semibold border border-[var(--nd-border-strong)]'
                      : 'text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Search Input */}
          <div className="relative flex-1 max-w-md">
            <Search className="w-3.5 h-3.5 text-[var(--nd-fg-subtle)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <label htmlFor="project-search-input" className="sr-only">
              Buscar proyecto por nombre, rama o tecnología
            </label>
            <input
              id="project-search-input"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar proyecto, branch o ruta..."
              className="w-full h-9 pl-8 pr-8 rounded-lg border border-[var(--nd-border-strong)] bg-[var(--nd-bg)] text-xs text-[var(--nd-fg)] placeholder:text-[var(--nd-fg-subtle)] focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Limpiar búsqueda"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--nd-fg-subtle)] hover:text-[var(--nd-fg)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Stack Filter Row */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            {STACK_OPTIONS.map((tech) => {
              const active = stackFilter === tech;
              return (
                <button
                  key={tech}
                  type="button"
                  onClick={() => setStackFilter(tech)}
                  className={`h-7 px-2.5 rounded-md border text-xs transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'border-[var(--nd-accent)] bg-[var(--nd-accent-soft)] text-[var(--nd-fg)] font-semibold'
                      : 'border-[var(--nd-border)] bg-[var(--nd-bg)] text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)]'
                  }`}
                >
                  {tech === 'all' ? 'Todo el stack' : tech}
                </button>
              );
            })}
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="text-xs font-medium text-[var(--nd-accent)] hover:underline cursor-pointer whitespace-nowrap"
            >
              Limpiar filtros
            </button>
          )}
        </div>
      </section>

      {/* Grouped Results */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-[var(--nd-border)] bg-[var(--nd-surface)] p-8 text-center space-y-3">
          <p className="text-sm font-medium text-[var(--nd-fg)]">
            Sin coincidencias para los filtros actuales.
          </p>
          <button
            type="button"
            onClick={resetFilters}
            className="h-8 px-3.5 rounded-lg bg-[var(--nd-accent)] text-white text-xs font-semibold hover:brightness-110 transition cursor-pointer"
          >
            Mostrar todos los proyectos
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          {renderGroup(
            'Desarrollo con Inteligencia Artificial',
            'C:\\Dev\\Desarrollo con Inteligencia Artificial',
            aiGroup
          )}
          {renderGroup('Development', 'C:\\Dev\\Development', devGroup)}
        </div>
      )}
    </div>
  );
}
