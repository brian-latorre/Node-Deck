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

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function routeIdeaLocally(rawInput: string): IdeaRouteResult {
  const trimmed = rawInput.trim();
  const normalized = trimmed.toLowerCase();

  // 1. Explicit prefix check (highest priority)
  for (const rule of ROUTING_RULES) {
    for (const prefix of rule.prefixes) {
      const regex = new RegExp(`(^|\\s)${escapeRegExp(prefix)}(?=\\s|$)`, 'i');
      if (regex.test(trimmed)) {
        const stripped = trimmed
          .replace(new RegExp(`(^|\\s)${escapeRegExp(prefix)}(?=\\s|$)`, 'gi'), ' ')
          .replace(/\s+/g, ' ')
          .trim();
        return {
          targetFile: rule.targetFile,
          matchedRule: `Prefijo ${prefix}`,
          cleanText: stripped || trimmed,
          tags: [rule.tag, 'prefijo'],
        };
      }
    }
  }

  // 2. Deterministic keyword check
  for (const rule of ROUTING_RULES) {
    for (const keyword of rule.keywords) {
      const regex = new RegExp(`(^|[^a-z0-9áéíóúñ])${escapeRegExp(keyword)}($|[^a-z0-9áéíóúñ])`, 'i');
      if (regex.test(normalized)) {
        return {
          targetFile: rule.targetFile,
          matchedRule: `Palabra clave "${keyword}"`,
          cleanText: trimmed,
          tags: [rule.tag, 'local'],
        };
      }
    }
  }

  // 3. Fallback to inbox.md
  return {
    targetFile: 'inbox.md',
    matchedRule: 'Sin coincidencia (inbox)',
    cleanText: trimmed,
    tags: ['inbox'],
  };
}

export function buildIdeaFrontmatterPreview(note: Pick<IdeaNote, 'targetFile' | 'createdAt' | 'source' | 'tags' | 'matchedRule' | 'cleanText'>): string {
  const tagList = note.tags.map((t) => `"${t}"`).join(', ');
  return [
    '---',
    `file: ideas/${note.targetFile}`,
    `created: ${note.createdAt}`,
    `source: ${note.source}`,
    `rule: "${note.matchedRule}"`,
    `tags: [${tagList}]`,
    '---',
    '',
    `- [ ] ${note.cleanText}`,
  ].join('\n');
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
