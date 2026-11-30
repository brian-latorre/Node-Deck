import type { IdeaNote } from '../types/nodedeck';

export function buildIdeasContextMarkdown(
  ideas: IdeaNote[],
  activeTag: string
): string {
  const normalizedTag = activeTag === 'all' ? 'all' : activeTag.replace(/\.md$/i, '');
  const headerTag = activeTag === 'all' ? 'todas' : `#${normalizedTag}`;
  const queryCmd =
    activeTag === 'all'
      ? 'python backend/scripts/query_ideas.py --limit 30'
      : `python backend/scripts/query_ideas.py --tag ${normalizedTag} --limit 30`;

  const lines: string[] = [
    `# NodeDeck Ideas (${headerTag}) · ${ideas.length} notas`,
    `<!-- Query CLI: \`${queryCmd}\` -->`,
    '',
  ];

  if (ideas.length === 0) {
    lines.push('_Sin notas en este filtro._');
  } else {
    for (const note of ideas) {
      const tag = note.targetFile.replace(/\.md$/i, '');
      const status = note.status === 'inbox' || note.targetFile === 'inbox.md' ? 'inbox' : 'ok';
      lines.push(`- [${tag}|${status}] ${note.cleanText} (${note.createdAt})`);
    }
  }

  lines.push('', `CLI: \`${queryCmd}\``);
  return lines.join('\n');
}
