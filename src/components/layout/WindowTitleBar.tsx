import {
  ArrowDownToLine,
  LayoutPanelTop,
  Maximize2,
  Minus,
  Moon,
  Power,
  RefreshCw,
  Sun,
  X,
} from 'lucide-react';
import type {
  ConnectionState,
  IdleGuardState,
  ThemeMode,
} from '../../types/nodedeck';
import {
  isPyWebViewAvailable,
  type WindowAction,
} from '../../services/windowBridge';

interface WindowTitleBarProps {
  connection: ConnectionState;
  idleGuard: IdleGuardState;
  theme: ThemeMode;
  onReconnect: () => void;
  onToggleIdleGuard: () => void;
  onToggleTheme: () => void;
  onWindowAction: (action: WindowAction) => void;
}

export function WindowTitleBar({
  connection,
  idleGuard,
  theme,
  onReconnect,
  onToggleIdleGuard,
  onToggleTheme,
  onWindowAction,
}: WindowTitleBarProps) {
  return (
    <header className="h-10 shrink-0 px-3 flex items-center justify-between gap-3 border-b border-[var(--nd-border)] bg-[var(--nd-surface)] pywebview-drag-region">
      {/* Left: Logo + Title + Connection Status + Idle Guard */}
      <div className="flex items-center gap-2.5 min-w-0 pywebview-no-drag">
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
              width="7"
              height="7"
              rx="1.5"
              fill="var(--nd-accent)"
            />
            <rect
              x="14.5"
              y="2.5"
              width="7"
              height="7"
              rx="1.5"
              fill="var(--nd-dot-on)"
              opacity="0.85"
            />
            <rect
              x="2.5"
              y="14.5"
              width="7"
              height="7"
              rx="1.5"
              fill="var(--nd-fg-subtle)"
              opacity="0.65"
            />
            <rect
              x="14.5"
              y="14.5"
              width="7"
              height="7"
              rx="1.5"
              stroke="var(--nd-accent)"
              strokeWidth="2"
            />
          </svg>
          <span className="text-sm font-bold tracking-tight text-[var(--nd-fg)] whitespace-nowrap">
            NodeDeck
          </span>
        </div>

        <span
          className="h-4 w-px bg-[var(--nd-border)] shrink-0"
          aria-hidden="true"
        />

        <button
          type="button"
          onClick={onReconnect}
          disabled={connection.checking}
          title="Clic para intentar reconectar con ws://127.0.0.1:8765/ws"
          className={`h-6 px-2 rounded-md border text-[11px] font-mono font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)] ${
            connection.mode === 'local'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-[var(--nd-ok)]'
              : 'border-[var(--nd-border-strong)] bg-[var(--nd-surface-muted)] text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)]'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              connection.mode === 'local'
                ? 'bg-[var(--nd-ok)]'
                : 'bg-[var(--nd-warn)]'
            }`}
            aria-hidden="true"
          />
          <span>{connection.mode === 'local' ? 'Local WS' : 'Mock Mode'}</span>
          <RefreshCw
            className={`w-3 h-3 ${connection.checking ? 'animate-spin' : ''}`}
          />
        </button>

        <button
          type="button"
          onClick={onToggleIdleGuard}
          title={
            idleGuard.armed
              ? 'Apaga la guardia de inactividad (60s)'
              : 'Activa la guardia de apagado tras 60s de inactividad'
          }
          className={`h-6 px-2 rounded-md border text-[11px] font-mono font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)] ${
            idleGuard.armed
              ? 'border-amber-500/45 bg-amber-500/12 text-[var(--nd-warn)]'
              : 'border-[var(--nd-border)] bg-transparent text-[var(--nd-fg-muted)] hover:bg-[var(--nd-surface-muted)] hover:text-[var(--nd-fg)]'
          }`}
        >
          <Power className="w-3 h-3" />
          <span>
            {idleGuard.armed
              ? `Guardia: ${idleGuard.timeoutSeconds}s`
              : 'Guardia: Inactiva'}
          </span>
        </button>
      </div>

      {/* Right: Theme Switch + Native WebView2 Window Controls */}
      <div className="flex items-center gap-1 shrink-0 pywebview-no-drag">
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={
            theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'
          }
          title={
            theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'
          }
          className="h-7 px-2 rounded-md text-xs font-medium text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
        >
          {theme === 'dark' ? (
            <Sun className="w-3.5 h-3.5" />
          ) : (
            <Moon className="w-3.5 h-3.5" />
          )}
          <span>{theme === 'dark' ? 'Claro' : 'Oscuro'}</span>
        </button>

        <span
          className="h-4 w-px bg-[var(--nd-border)] mx-1 shrink-0"
          aria-hidden="true"
        />

        {isPyWebViewAvailable() && (
          <button
            type="button"
            onClick={() => onWindowAction('redockTopVertical')}
            aria-label="Reanclar en monitor vertical"
            title="Reanclar en monitor vertical"
            className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
          >
            <LayoutPanelTop className="w-3.5 h-3.5" />
          </button>
        )}

        <button
          type="button"
          onClick={() => onWindowAction('hideToTray')}
          aria-label="Ocultar en bandeja"
          title="Ocultar en bandeja del sistema"
          className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
        >
          <ArrowDownToLine className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => onWindowAction('minimize')}
          aria-label="Minimizar ventana"
          title="Minimizar ventana"
          className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => onWindowAction('toggleMaximize')}
          aria-label="Maximizar ventana"
          title="Maximizar o restaurar ventana"
          className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
        >
          <Maximize2 className="w-3 h-3" />
        </button>

        <button
          type="button"
          onClick={() => onWindowAction('close')}
          aria-label="Cerrar ventana"
          title="Cerrar NodeDeck"
          className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--nd-fg-muted)] hover:text-white hover:bg-red-600 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
}
