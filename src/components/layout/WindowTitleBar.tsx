import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowDownToLine,
  Check,
  HardDrive,
  LayoutPanelTop,
  Maximize2,
  Minus,
  Palette,
  Power,
  RefreshCw,
  Settings,
  X,
} from 'lucide-react';
import type {
  ConnectionState,
  IdleGuardState,
  ThemeId,
} from '../../types/nodedeck';
import {
  getThemeDefinition,
  THEMES,
} from '../../services/theme';
import {
  startNativeDrag,
  type WindowAction,
} from '../../services/windowBridge';

interface WindowTitleBarProps {
  connection: ConnectionState;
  idleGuard: IdleGuardState;
  lowDiskAlert: boolean;
  theme: ThemeId;
  onReconnect: () => void;
  onToggleIdleGuard: () => void;
  onOpenStorageDrawer: () => void;
  onSelectTheme: (themeId: ThemeId) => void;
  onOpenSettings: () => void;
  onWindowAction: (action: WindowAction) => void;
}

export function WindowTitleBar({
  connection,
  idleGuard,
  lowDiskAlert,
  theme,
  onReconnect,
  onToggleIdleGuard,
  onOpenStorageDrawer,
  onSelectTheme,
  onOpenSettings,
  onWindowAction,
}: WindowTitleBarProps) {
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const themeMenuRef = useRef<HTMLDivElement | null>(null);
  const activeThemeDef = getThemeDefinition(theme);

  useEffect(() => {
    if (!themeMenuOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (
        themeMenuRef.current &&
        !themeMenuRef.current.contains(event.target as Node)
      ) {
        setThemeMenuOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setThemeMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [themeMenuOpen]);

  const handleTitleBarMouseDown = (event: React.MouseEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (
      target?.closest(
        'button, a, input, [role="button"], [role="menu"], [data-no-drag="true"]'
      )
    ) {
      return;
    }
    if (event.detail >= 2) {
      onWindowAction('toggleMaximize');
      return;
    }
    startNativeDrag();
  };

  return (
    <header
      onMouseDown={handleTitleBarMouseDown}
      className="h-10 shrink-0 px-3 flex items-center justify-between gap-2.5 border-b border-[var(--nd-border)] bg-[var(--nd-surface)] pywebview-drag-region"
    >
      {/* Left: Brand + Connection + Idle Guard */}
      <div className="flex items-center gap-2 min-w-0 pywebview-no-drag">
        <div className="flex items-center gap-2 shrink-0">
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <rect
              x="2.5"
              y="2.5"
              width="7.5"
              height="7.5"
              rx="2.2"
              fill="var(--nd-accent)"
            />
            <rect
              x="14"
              y="2.5"
              width="7.5"
              height="7.5"
              rx="2.2"
              fill="var(--nd-accent-rose)"
              opacity="0.9"
            />
            <rect
              x="2.5"
              y="14"
              width="7.5"
              height="7.5"
              rx="2.2"
              fill="var(--nd-fg-subtle)"
              opacity="0.55"
            />
            <rect
              x="14"
              y="14"
              width="7.5"
              height="7.5"
              rx="2.2"
              stroke="var(--nd-accent)"
              strokeWidth="1.8"
            />
          </svg>
          <span className="text-sm font-bold tracking-tight text-[var(--nd-fg)] whitespace-nowrap">
            NodeDeck
          </span>
        </div>

        <span
          className="h-3.5 w-px bg-[var(--nd-border)] shrink-0"
          aria-hidden="true"
        />

        <button
          type="button"
          onClick={onReconnect}
          disabled={connection.checking}
          title="Reconectar con 127.0.0.1:8765"
          className={`h-6 px-2.5 rounded-full border text-[11px] font-mono font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)] ${
            connection.mode === 'local'
              ? 'border-[var(--status-ok-border)] bg-[var(--status-ok-bg)] text-[var(--status-ok)]'
              : 'border-[var(--nd-border-strong)] bg-[var(--nd-surface-muted)] text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)]'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              connection.mode === 'local'
                ? 'bg-[var(--status-ok)]'
                : 'bg-[var(--status-warn)]'
            }`}
            aria-hidden="true"
          />
          <span>{connection.mode === 'local' ? 'Local' : 'Mock'}</span>
          <RefreshCw
            className={`w-3 h-3 ${connection.checking ? 'animate-spin' : ''}`}
          />
        </button>

        <button
          type="button"
          onClick={onToggleIdleGuard}
          title="Guardia de inactividad"
          className={`h-6 px-2.5 rounded-full border text-[11px] font-mono font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)] ${
            idleGuard.armed
              ? 'border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] text-[var(--status-warn)]'
              : 'border-[var(--nd-border)] bg-transparent text-[var(--nd-fg-muted)] hover:bg-[var(--nd-surface-muted)] hover:text-[var(--nd-fg)]'
          }`}
        >
          <Power className="w-3 h-3" />
          <span>
            {idleGuard.armed ? `${idleGuard.timeoutSeconds}s` : 'Guardia'}
          </span>
        </button>

        {lowDiskAlert && (
          <button
            type="button"
            onClick={onOpenStorageDrawer}
            title="Espacio bajo en disco C:. Abrir limpieza."
            className="h-6 px-2.5 rounded-full border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] text-[var(--status-warn)] text-[11px] font-mono font-medium flex items-center gap-1.5 transition-opacity hover:opacity-90 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
          >
            <HardDrive className="w-3 h-3 shrink-0" />
            <span>C: bajo espacio</span>
          </button>
        )}
      </div>

      {/* Right: Ajustes + Theme Switcher + Vertical Dock + Native Window Controls */}
      <div className="flex items-center gap-1 shrink-0 pywebview-no-drag">
        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Abrir ajustes"
          title="Ajustes de rutas y entorno"
          className="h-7 px-2.5 rounded-full text-xs font-medium text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
        >
          <Settings className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Ajustes</span>
        </button>

        {/* Multi-Theme Switcher Popover */}
        <div ref={themeMenuRef} className="relative" data-no-drag="true">
          <button
            type="button"
            onClick={() => setThemeMenuOpen((prev) => !prev)}
            aria-label="Cambiar tema"
            aria-expanded={themeMenuOpen}
            aria-haspopup="menu"
            title={`Tema: ${activeThemeDef.label}`}
            className={`h-7 px-2 rounded-full text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)] ${
              themeMenuOpen
                ? 'bg-[var(--nd-surface-muted)] text-[var(--nd-fg)]'
                : 'text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)]'
            }`}
          >
            <Palette className="w-3.5 h-3.5" />
            <span
              className="w-2.5 h-2.5 rounded-full border border-[var(--nd-border-strong)] shrink-0"
              style={{
                background: `linear-gradient(135deg, ${activeThemeDef.swatchAccent}, ${activeThemeDef.swatchAccent2})`,
              }}
              aria-hidden="true"
            />
          </button>

          <AnimatePresence>
            {themeMenuOpen && (
              <motion.div
                role="menu"
                aria-label="Temas de NodeDeck"
                initial={{ opacity: 0, y: -4, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -4, scale: 0.97 }}
                transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                className="absolute right-0 top-9 z-50 w-52 rounded-2xl border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] shadow-xl p-1.5 space-y-0.5"
              >
                {THEMES.map((item) => {
                  const isSelected = item.id === theme;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={isSelected}
                      onClick={() => {
                        onSelectTheme(item.id);
                        setThemeMenuOpen(false);
                      }}
                      className={`relative w-full h-8 px-2.5 rounded-xl text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        isSelected
                          ? 'text-[var(--nd-fg)] font-semibold'
                          : 'text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)]'
                      }`}
                    >
                      {isSelected && (
                        <motion.span
                          layoutId="nodedeck-theme-menu-active"
                          transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                          className="absolute inset-0 rounded-xl bg-[var(--nd-surface-muted)] border border-[var(--nd-accent-border)]"
                        />
                      )}
                      <span className="relative z-10 flex items-center gap-2 min-w-0">
                        <span
                          className="w-3.5 h-3.5 rounded-full border border-[var(--nd-border-strong)] flex items-center justify-center shrink-0 overflow-hidden"
                          style={{ backgroundColor: item.swatchBg }}
                          aria-hidden="true"
                        >
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: item.swatchAccent }}
                          />
                        </span>
                        <span className="truncate">{item.label}</span>
                      </span>
                      {isSelected && (
                        <Check className="relative z-10 w-3.5 h-3.5 text-[var(--nd-accent)] shrink-0" />
                      )}
                    </button>
                  );
                })}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <span
          className="h-3.5 w-px bg-[var(--nd-border)] mx-0.5 shrink-0"
          aria-hidden="true"
        />

        <button
          type="button"
          onClick={() => onWindowAction('redockTopVertical')}
          aria-label="Anclar vertical"
          title="Anclar vertical"
          className="h-7 px-2 rounded-full text-[11px] font-medium text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
        >
          <LayoutPanelTop className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Anclar vertical</span>
        </button>

        <button
          type="button"
          onClick={() => onWindowAction('hideToTray')}
          aria-label="Ocultar en bandeja"
          title="Bandeja"
          className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
        >
          <ArrowDownToLine className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => onWindowAction('minimize')}
          aria-label="Minimizar ventana"
          title="Minimizar"
          className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => onWindowAction('toggleMaximize')}
          aria-label="Maximizar o restaurar"
          title="Maximizar / Restaurar"
          className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
        >
          <Maximize2 className="w-3 h-3" />
        </button>

        <button
          type="button"
          onClick={() => onWindowAction('close')}
          aria-label="Cerrar ventana"
          title="Cerrar"
          className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--nd-fg-muted)] hover:text-white hover:bg-[var(--status-danger)] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
}
