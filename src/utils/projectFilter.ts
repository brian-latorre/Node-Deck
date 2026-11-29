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
