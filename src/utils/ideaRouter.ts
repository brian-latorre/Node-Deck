import type { IdeaNote, IdeaTargetFile } from '../types/nodedeck';

export interface IdeaRouteResult {
  targetFile: IdeaTargetFile;
  matchedRule: string;
  cleanText: string;
  tags: string[];
}

const TAG_ALIAS_MAP: Record<string, { tag: string; targetFile: IdeaTargetFile }> = {
  mc: { tag: 'minecraft', targetFile: 'minecraft.md' },
  minecraft: { tag: 'minecraft', targetFile: 'minecraft.md' },
  packwiz: { tag: 'minecraft', targetFile: 'minecraft.md' },
  web: { tag: 'web', targetFile: 'web.md' },
  api: { tag: 'web', targetFile: 'web.md' },
  ui: { tag: 'web', targetFile: 'web.md' },
  react: { tag: 'web', targetFile: 'web.md' },
  study: { tag: 'career', targetFile: 'career.md' },
  career: { tag: 'career', targetFile: 'career.md' },
  estudio: { tag: 'career', targetFile: 'career.md' },
  entrevista: { tag: 'career', targetFile: 'career.md' },
  deck: { tag: 'nodedeck', targetFile: 'nodedeck.md' },
  nodedeck: { tag: 'nodedeck', targetFile: 'nodedeck.md' },
  mcp: { tag: 'nodedeck', targetFile: 'nodedeck.md' },
};

const STRICT_EXACT_PROJECT_ALIASES: Array<{
  word: string;
  tag: string;
  targetFile: IdeaTargetFile;
}> = [
  { word: 'minecraft', tag: 'minecraft', targetFile: 'minecraft.md' },
  { word: 'packwiz', tag: 'minecraft', targetFile: 'minecraft.md' },
  { word: 'nodedeck', tag: 'nodedeck', targetFile: 'nodedeck.md' },
];

const INTERNAL_META_TAGS = new Set([
  'inbox',
  'prefijo',
  'local',
  'lote',
  'lote-ia',
  'batch',
  'triage',
  'clasificar',
]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesWholeWord(haystack: string, word: string): boolean {
  const regex = new RegExp(
    `(^|[^a-z0-9áéíóúñ_-])${escapeRegExp(word)}($|[^a-z0-9áéíóúñ_-])`,
    'i'
  );
  return regex.test(haystack);
}

export function normalizeTagSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function extractIdeaTags(note: Pick<IdeaNote, 'tags' | 'targetFile'>): string[] {
  const result = new Set<string>();
  for (const raw of note.tags) {
    const slug = normalizeTagSlug(raw);
    if (slug && !INTERNAL_META_TAGS.has(slug)) {
      result.add(slug);
    }
  }
  const fileBase = normalizeTagSlug(note.targetFile.replace(/\.md$/i, ''));
  if (fileBase && fileBase !== 'inbox' && result.size === 0) {
    result.add(fileBase);
  }
  return Array.from(result);
}

export function isInboxIdea(note: Pick<IdeaNote, 'status' | 'targetFile' | 'tags'>): boolean {
  if (note.status === 'inbox') return true;
  if (note.targetFile === 'inbox.md') return true;
  return note.tags.length === 1 && normalizeTagSlug(note.tags[0]) === 'inbox';
}

export function buildDynamicIdeaFilterTags(
  ideas: IdeaNote[],
  projectNames: string[]
): string[] {
  const tagSet = new Set<string>();
  for (const idea of ideas) {
    for (const tag of extractIdeaTags(idea)) {
      tagSet.add(tag);
    }
  }
  for (const name of projectNames) {
    const slug = normalizeTagSlug(name);
    if (slug && !INTERNAL_META_TAGS.has(slug)) {
      tagSet.add(slug);
    }
  }
  return Array.from(tagSet).sort((a, b) => a.localeCompare(b));
}

export function routeIdeaLocally(
  rawInput: string,
  discoveredSlugs: string[] = []
): IdeaRouteResult {
  const trimmed = rawInput.trim();
  const normalized = trimmed.toLowerCase();

  // 1. Explicit #hashtag extraction ONLY (never injects #lote or #web)
  const hashtagRegex = /(?:^|\s)#([a-zA-Z0-9áéíóúñ_-]+)/g;
  const rawTokens: string[] = [];
  let match: RegExpExecArray | null = hashtagRegex.exec(trimmed);
  while (match !== null) {
    rawTokens.push(match[1]);
    match = hashtagRegex.exec(trimmed);
  }

  if (rawTokens.length > 0) {
    const uniqueTags: string[] = [];
    let resolvedTarget: IdeaTargetFile | null = null;

    for (const token of rawTokens) {
      const slug = normalizeTagSlug(token);
      if (!slug || INTERNAL_META_TAGS.has(slug)) continue;
      const alias = TAG_ALIAS_MAP[slug];
      const canonical = alias ? alias.tag : slug;
      if (!uniqueTags.includes(canonical)) {
        uniqueTags.push(canonical);
      }
      if (!resolvedTarget && alias) {
        resolvedTarget = alias.targetFile;
      }
    }

    if (uniqueTags.length > 0) {
      const primaryTag = uniqueTags[0];
      const targetFile: IdeaTargetFile = resolvedTarget ?? `${primaryTag}.md`;

      const stripped = trimmed
        .replace(/(?:^|\s)#[a-zA-Z0-9áéíóúñ_-]+(?=\s|$)/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      const firstRaw = rawTokens[0].toLowerCase();
      const matchedRule =
        rawTokens.length === 1
          ? TAG_ALIAS_MAP[normalizeTagSlug(firstRaw)]
            ? `Prefijo #${firstRaw}`
            : `Etiqueta #${primaryTag}`
          : `Etiquetas ${uniqueTags.map((t) => `#${t}`).join(' ')}`;

      return {
        targetFile,
        matchedRule,
        cleanText: stripped || trimmed,
        tags: uniqueTags,
      };
    }
  }

  // 2. Exact whole-word match against discovered local project folders
  const matchedProjectTags: string[] = [];
  for (const rawSlug of discoveredSlugs) {
    const slug = normalizeTagSlug(rawSlug);
    if (!slug || slug.length < 3 || INTERNAL_META_TAGS.has(slug)) continue;
    const spaced = slug.replace(/-/g, ' ');
    if (
      (matchesWholeWord(normalized, slug) ||
        (spaced !== slug && matchesWholeWord(normalized, spaced))) &&
      !matchedProjectTags.includes(slug)
    ) {
      matchedProjectTags.push(slug);
    }
  }

  if (matchedProjectTags.length > 0) {
    const primary = matchedProjectTags[0];
    return {
      targetFile: `${primary}.md`,
      matchedRule: `Proyecto "${primary}"`,
      cleanText: trimmed,
      tags: matchedProjectTags,
    };
  }

  // 3. Exact whole-word match for known workspace pillars (no generic catch-alls)
  for (const alias of STRICT_EXACT_PROJECT_ALIASES) {
    if (matchesWholeWord(normalized, alias.word)) {
      return {
        targetFile: alias.targetFile,
        matchedRule: `Proyecto "${alias.word}"`,
        cleanText: trimmed,
        tags: [alias.tag],
      };
    }
  }

  // 4. Unmatched notes stay cleanly in inbox (never forced into #web or #lote)
  return {
    targetFile: 'inbox.md',
    matchedRule: 'Sin coincidencia (inbox)',
    cleanText: trimmed,
    tags: ['inbox'],
  };
}

export function buildIdeaFrontmatterPreview(
  note: Pick<
    IdeaNote,
    'targetFile' | 'createdAt' | 'source' | 'tags' | 'matchedRule' | 'cleanText'
  > & { obsidianSynced?: boolean }
): string {
  const tagList = note.tags.map((t) => `"${t}"`).join(', ');
  const lines = [
    '---',
    `file: ideas/${note.targetFile}`,
    `created: ${note.createdAt}`,
    `source: ${note.source}`,
    `rule: "${note.matchedRule}"`,
    `tags: [${tagList}]`,
  ];
  if (note.obsidianSynced !== undefined) {
    lines.push(`obsidian_mirror: ${note.obsidianSynced ? 'synced' : 'local_sqlite'}`);
  }
  lines.push('---', '', `- [ ] ${note.cleanText}`);
  return lines.join('\n');
}

export function classifyInboxForBatchTriage(
  rawText: string,
  discoveredSlugs: string[] = []
): {
  matched: boolean;
  targetFile: IdeaTargetFile;
  matchedRule: string;
  tags: string[];
} {
  const direct = routeIdeaLocally(rawText, discoveredSlugs);
  if (direct.targetFile !== 'inbox.md') {
    return {
      matched: true,
      targetFile: direct.targetFile,
      matchedRule: direct.matchedRule,
      tags: direct.tags.filter((t) => !INTERNAL_META_TAGS.has(normalizeTagSlug(t))),
    };
  }

  // Never hallucinate #lote or #web on unmatched notes — keep cleanly in inbox.
  return {
    matched: false,
    targetFile: 'inbox.md',
    matchedRule: 'Sin coincidencia (inbox)',
    tags: ['inbox'],
  };
}
