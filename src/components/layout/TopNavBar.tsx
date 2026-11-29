import { motion } from 'motion/react';
import {
  Cpu,
  FolderGit2,
  Lightbulb,
  SlidersHorizontal,
} from 'lucide-react';
import type { NavTabId } from '../../types/nodedeck';

interface TopNavBarProps {
  activeTab: NavTabId;
  onSelectTab: (tab: NavTabId) => void;
  runningServicesCount: number;
  activeAgentsCount: number;
  inboxIdeasCount: number;
}

const TABS: Array<{
  id: NavTabId;
  label: string;
  icon: typeof SlidersHorizontal;
}> = [
  { id: 'control', label: 'Control', icon: SlidersHorizontal },
  { id: 'projects', label: 'Proyectos', icon: FolderGit2 },
  { id: 'agents', label: 'Agentes', icon: Cpu },
  { id: 'ideas', label: 'Ideas', icon: Lightbulb },
];

export function TopNavBar({
  activeTab,
  onSelectTab,
  runningServicesCount,
  activeAgentsCount,
  inboxIdeasCount,
}: TopNavBarProps) {
  const getCountHint = (id: NavTabId): string | null => {
    if (id === 'control') return `${runningServicesCount}`;
    if (id === 'agents' && activeAgentsCount > 0) return `${activeAgentsCount}`;
    if (id === 'ideas' && inboxIdeasCount > 0) return `${inboxIdeasCount}`;
    return null;
  };

  return (
    <nav
      aria-label="Navegación principal"
      className="h-11 shrink-0 px-4 flex items-center justify-between border-b border-[var(--nd-border)] bg-[var(--nd-surface)]"
    >
      <div
        role="tablist"
        aria-label="Módulos de NodeDeck"
        className="flex items-center gap-1 p-1 rounded-lg bg-[var(--nd-surface-muted)] border border-[var(--nd-border)]"
      >
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          const countHint = getCountHint(tab.id);

          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onSelectTab(tab.id)}
              className={`relative h-7 px-3.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)] ${
                isActive
                  ? 'text-[var(--nd-fg)]'
                  : 'text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)]'
              }`}
            >
              {isActive && (
                <motion.span
                  layoutId="nodedeck-active-tab"
                  transition={{ type: 'spring', stiffness: 380, damping: 28 }}
                  className="absolute inset-0 rounded-md bg-[var(--nd-surface)] border border-[var(--nd-border-strong)] shadow-xs"
                />
              )}
              <Icon className="w-3.5 h-3.5 relative z-10" />
              <span className="relative z-10">{tab.label}</span>
              {countHint !== null && (
                <span className="relative z-10 font-mono text-[10px] tabular-nums text-[var(--nd-fg-muted)]">
                  {countHint}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="hidden sm:flex items-center gap-2 text-[11px] text-[var(--nd-fg-muted)] font-mono tabular-nums whitespace-nowrap">
        <span>
          {runningServicesCount}{' '}
          {runningServicesCount === 1 ? 'servicio activo' : 'servicios activos'}
        </span>
        <span aria-hidden="true">·</span>
        <span>
          {activeAgentsCount > 0
            ? `${activeAgentsCount} ${
                activeAgentsCount === 1 ? 'agente activo' : 'agentes activos'
              }`
            : 'Sin agentes activos'}
        </span>
      </div>
    </nav>
  );
}
