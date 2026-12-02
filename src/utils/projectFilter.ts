import type {
  ProjectEntry,
  ProjectEnvironment,
  TechStackTag,
} from '../types/nodedeck';

export type ProjectEnvFilter = 'all' | ProjectEnvironment;

export interface ProjectFilterCriteria {
  environment: ProjectEnvFilter;
  query: string;
  stack: TechStackTag | 'all';
}

export function filterProjects(
  projects: ProjectEntry[],
  criteria: ProjectFilterCriteria
): ProjectEntry[] {
  const normalizedQuery = criteria.query.trim().toLowerCase();

  return projects.filter((project) => {
    if (
      criteria.environment !== 'all' &&
      project.environment !== criteria.environment
    ) {
      return false;
    }

    if (criteria.stack !== 'all' && !project.stack.includes(criteria.stack)) {
      return false;
    }

    if (normalizedQuery.length > 0) {
      const haystack = [
        project.name,
        project.gitBranch,
        project.fullPath,
        ...project.stack,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(normalizedQuery)) {
        return false;
      }
    }

    return true;
  });
}

export interface ProjectGroup {
  rootPath: string;
  environment: ProjectEnvironment;
  title: string;
  items: ProjectEntry[];
}

const ENV_GROUP_ORDER: Record<ProjectEnvironment, number> = {
  mcps: 0,
  'ai-dev': 1,
  development: 2,
};

function inferGroupTitle(
  rootPath: string,
  environment: ProjectEnvironment
): string {
  const clean = rootPath.replace(/[\\/]+$/, '');
  const parts = clean.split(/[\\/]/).filter(Boolean);
  const tail = parts[parts.length - 1] ?? clean;
  const lowerTail = tail.toLowerCase();

  if (environment === 'mcps' || lowerTail === 'mcps' || lowerTail === 'msps') {
    return 'MCPs';
  }
  if (environment === 'ai-dev') {
    return 'AI Dev';
  }
  if (lowerTail === 'development') {
    return 'Development';
  }
  return tail || 'Proyectos';
}

export function groupProjectsByRoot(projects: ProjectEntry[]): ProjectGroup[] {
  const byKey = new Map<string, ProjectGroup>();

  for (const project of projects) {
    const rootPath = project.rootPath || '';
    const key = `${project.environment}::${rootPath.toLowerCase()}`;
    let group = byKey.get(key);
    if (!group) {
      group = {
        rootPath,
        environment: project.environment,
        title: inferGroupTitle(rootPath, project.environment),
        items: [],
      };
      byKey.set(key, group);
    }
    group.items.push(project);
  }

  return Array.from(byKey.values()).sort((a, b) => {
    const orderDiff =
      (ENV_GROUP_ORDER[a.environment] ?? 99) -
      (ENV_GROUP_ORDER[b.environment] ?? 99);
    if (orderDiff !== 0) return orderDiff;
    return a.title.localeCompare(b.title);
  });
}

export function formatTokenCompact(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(2)}M`;
  }
  if (tokens >= 1_000) {
    return `${(tokens / 1_000).toFixed(1)}k`;
  }
  return `${tokens}`;
}

export function formatDurationShort(totalSeconds: number): string {
  if (totalSeconds <= 0) return '0s';
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }
  return `${seconds}s`;
}
