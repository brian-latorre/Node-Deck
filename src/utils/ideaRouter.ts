import type { IdeaNote, IdeaTargetFile } from '../types/nodedeck';

export interface IdeaRouteResult {
  targetFile: IdeaTargetFile;
  matchedRule: string;
  cleanText: string;
  tags: string[];
}

interface RuleDef {
  targetFile: IdeaTargetFile;
  prefixes: string[];
  keywords: string[];
  tag: string;
}

const ROUTING_RULES: RuleDef[] = [
  {
    targetFile: 'minecraft.md',
    prefixes: ['#mc', '#minecraft', '#packwiz'],
    keywords: [
      'minecraft',
      'mod',
      'mods',
      'modpack',
      'servidor',
      'chunk',
      'chunks',
      'packwiz',
      'forge',
      'fabric',
      'neoforge',
      'tunnel',
      'túnel',
    ],
    tag: 'minecraft',
  },
  {
    targetFile: 'web.md',
    prefixes: ['#web', '#api', '#ui', '#react'],
    keywords: [
      'react',
      'api',
      'fastapi',
      'tailwind',
      'css',
      'frontend',
      'backend',
      'endpoint',
      'vite',
      'typescript',
      'postgres',
      'docker',
    ],
    tag: 'web',
  },
  {
    targetFile: 'career.md',
    prefixes: ['#study', '#career', '#estudio', '#entrevista'],
    keywords: [
      'entrevista',
      'algoritmo',
      'algoritmos',
      'practica',
      'práctica',
      'cv',
      'leetcode',
      'sistema',
      'arquitectura',
      'estudio',
      'repasar',
      'sql',
    ],
    tag: 'career',
  },
  {
    targetFile: 'nodedeck.md',
    prefixes: ['#deck', '#nodedeck', '#mcp'],
    keywords: [
      'nodedeck',
      'pywebview',
      'webview2',
      'mcp',
      'daemon',
      'tray',
      'bandeja',
      'guardia',
      'manifest',
    ],
    tag: 'nodedeck',
  },
];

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

const INTERNAL_META_TAGS = new Set(['inbox', 'prefijo', 'local', 'lote-ia']);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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

  // 1. Explicit #hashtag extraction (supports multiple tags like "#node-red #minecraft")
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
      if (!slug) continue;
      const alias = TAG_ALIAS_MAP[slug];
      const canonical = alias ? alias.tag : slug;
      if (!uniqueTags.includes(canonical)) {
        uniqueTags.push(canonical);
      }
      if (!resolvedTarget && alias) {
        resolvedTarget = alias.targetFile;
      }
    }

    const primaryTag = uniqueTags[0] ?? 'inbox';
    const targetFile: IdeaTargetFile =
      resolvedTarget ?? (primaryTag === 'inbox' ? 'inbox.md' : `${primaryTag}.md`);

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
      tags: uniqueTags.length > 0 ? uniqueTags : ['inbox'],
    };
  }

  // 2. Discovered project slug check
  const matchedProjectTags: string[] = [];
  for (const rawSlug of discoveredSlugs) {
    const slug = normalizeTagSlug(rawSlug);
    if (!slug || slug.length < 3) continue;
    const regex = new RegExp(
      `(^|[^a-z0-9áéíóúñ_-])${escapeRegExp(slug)}($|[^a-z0-9áéíóúñ_-])`,
      'i'
    );
    if (regex.test(normalized) && !matchedProjectTags.includes(slug)) {
      matchedProjectTags.push(slug);
    }
  }

  // 3. Deterministic keyword check (word boundaries include _ and - to avoid splitting project slugs)
  for (const rule of ROUTING_RULES) {
    for (const keyword of rule.keywords) {
      const regex = new RegExp(
        `(^|[^a-z0-9áéíóúñ_-])${escapeRegExp(keyword)}($|[^a-z0-9áéíóúñ_-])`,
        'i'
      );
      if (regex.test(normalized)) {
        const combinedTags = Array.from(new Set([rule.tag, ...matchedProjectTags]));
        return {
          targetFile: rule.targetFile,
          matchedRule: `Palabra clave "${keyword}"`,
          cleanText: trimmed,
          tags: combinedTags,
        };
      }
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

  // 4. Fallback to inbox.md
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

export function classifyInboxForBatchTriage(rawText: string): {
  targetFile: IdeaTargetFile;
  matchedRule: string;
  tags: string[];
} {
  const direct = routeIdeaLocally(rawText);
  if (direct.targetFile !== 'inbox.md') {
    return {
      targetFile: direct.targetFile,
      matchedRule: 'Lote IA (regla detectada)',
      tags: [...direct.tags.filter((t) => t !== 'local'), 'lote-ia'],
    };
  }

  const lower = rawText.toLowerCase();
  if (/mapa|textura|ram|backup|respaldo|jugadores|mundo/.test(lower)) {
    return {
      targetFile: 'minecraft.md',
      matchedRule: 'Lote IA (contexto juego)',
      tags: ['minecraft', 'lote-ia'],
    };
  }
  if (/portafolio|postular|ingles|inglés|libro|curso|nota/.test(lower)) {
    return {
      targetFile: 'career.md',
      matchedRule: 'Lote IA (estudio)',
      tags: ['career', 'lote-ia'],
    };
  }
  if (/atajo|ventana|sonido|tema|icono|ícono/.test(lower)) {
    return {
      targetFile: 'nodedeck.md',
      matchedRule: 'Lote IA (escritorio)',
      tags: ['nodedeck', 'lote-ia'],
    };
  }
  return {
    targetFile: 'web.md',
    matchedRule: 'Lote IA (desarrollo)',
    tags: ['web', 'lote-ia'],
  };
}
