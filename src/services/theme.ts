import type { ThemeId } from '../types/nodedeck';

export interface ThemeDefinition {
  id: ThemeId;
  label: string;
  shortLabel: string;
  isDark: boolean;
  swatchBg: string;
  swatchSurface: string;
  swatchAccent: string;
  swatchAccent2: string;
}

export const DEFAULT_THEME_ID: ThemeId = 'plum-rose';

export const THEME_STORAGE_KEY = 'nodedeck.theme.v2';
const LEGACY_THEME_STORAGE_KEY = 'nodedeck.theme';

export const THEMES: readonly ThemeDefinition[] = [
  {
    id: 'plum-rose',
    label: 'Plum Rose',
    shortLabel: 'Plum',
    isDark: true,
    swatchBg: '#09080c',
    swatchSurface: '#121017',
    swatchAccent: '#a855f7',
    swatchAccent2: '#e879a9',
  },
  {
    id: 'obsidian-graphite',
    label: 'Obsidian Graphite',
    shortLabel: 'Obsidian',
    isDark: true,
    swatchBg: '#0a0a0c',
    swatchSurface: '#141418',
    swatchAccent: '#a1a1aa',
    swatchAccent2: '#e4e4e7',
  },
  {
    id: 'midnight-indigo',
    label: 'Midnight Indigo',
    shortLabel: 'Indigo',
    isDark: true,
    swatchBg: '#080a12',
    swatchSurface: '#101422',
    swatchAccent: '#6366f1',
    swatchAccent2: '#818cf8',
  },
  {
    id: 'alabaster-plum',
    label: 'Alabaster Plum',
    shortLabel: 'Alabaster',
    isDark: false,
    swatchBg: '#f8f6fa',
    swatchSurface: '#ffffff',
    swatchAccent: '#7e22ce',
    swatchAccent2: '#be185d',
  },
  {
    id: 'paper-minimal',
    label: 'Paper Minimal',
    shortLabel: 'Paper',
    isDark: false,
    swatchBg: '#f6f6f7',
    swatchSurface: '#ffffff',
    swatchAccent: '#18181b',
    swatchAccent2: '#52525b',
  },
] as const;

const VALID_THEME_SET = new Set<string>(THEMES.map((t) => t.id));

export function isValidThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && VALID_THEME_SET.has(value);
}

export function getThemeDefinition(themeId: ThemeId): ThemeDefinition {
  return THEMES.find((t) => t.id === themeId) ?? THEMES[0];
}

export function loadSavedTheme(): ThemeId {
  if (typeof window === 'undefined') {
    return DEFAULT_THEME_ID;
  }
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (isValidThemeId(stored)) {
      return stored;
    }
    const legacy = window.localStorage.getItem(LEGACY_THEME_STORAGE_KEY);
    if (legacy === 'light') return 'alabaster-plum';
    if (legacy === 'dark') return 'plum-rose';
  } catch {
    // Ignore storage access errors in restricted webviews
  }
  return DEFAULT_THEME_ID;
}

export function saveThemeLocally(themeId: ThemeId): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, themeId);
  } catch {
    // Ignore storage access errors
  }
}

export function applyThemeToDocument(themeId: ThemeId): void {
  if (typeof document === 'undefined') return;
  const def = getThemeDefinition(themeId);
  const root = document.documentElement;
  root.setAttribute('data-theme', def.id);
  root.classList.toggle('dark', def.isDark);
  root.style.colorScheme = def.isDark ? 'dark' : 'light';
}
