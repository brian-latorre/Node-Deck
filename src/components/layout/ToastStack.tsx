import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Undo2, X } from 'lucide-react';
import type { ToastMessage } from '../../types/nodedeck';

interface ToastStackProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
  onUndo?: (toast: ToastMessage) => Promise<void> | void;
}

export function ToastStack({ toasts, onDismiss, onUndo }: ToastStackProps) {
  const [undoingId, setUndoingId] = useState<string | null>(null);

  const handleUndo = async (toast: ToastMessage) => {
    if (!onUndo || undoingId === toast.id) return;
    setUndoingId(toast.id);
    try {
      await onUndo(toast);
    } finally {
      setUndoingId(null);
    }
  };

  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-md pointer-events-none"
    >
      <AnimatePresence initial={false}>
        {toasts.map((toast) => {
          const borderTone =
            toast.tone === 'success'
              ? 'border-[var(--status-ok-border)]'
              : toast.tone === 'warn'
                ? 'border-[var(--status-warn-border)]'
                : toast.tone === 'error'
                  ? 'border-[var(--status-danger-border)]'
                  : 'border-[var(--nd-border-strong)]';

          const showUndo = Boolean(toast.undoable && toast.undoPayload && onUndo);

          return (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, y: 12, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 380, damping: 28 }}
              className={`pointer-events-auto px-3.5 py-2.5 rounded-2xl border ${borderTone} bg-[var(--nd-surface)] text-xs text-[var(--nd-fg)] shadow-lg flex items-center justify-between gap-2.5`}
            >
              <span className="leading-snug">{toast.message}</span>

              <div className="flex items-center gap-1.5 shrink-0">
                {showUndo && (
                  <button
                    type="button"
                    disabled={undoingId === toast.id}
                    onClick={() => void handleUndo(toast)}
                    className="h-6 px-2.5 rounded-full border border-[var(--nd-border-strong)] bg-[var(--nd-bg)] hover:border-[var(--nd-accent)] text-[11px] font-semibold text-[var(--nd-accent)] disabled:opacity-50 flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
                  >
                    <Undo2 className="w-3 h-3" />
                    <span>Deshacer</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onDismiss(toast.id)}
                  aria-label="Cerrar aviso"
                  className="text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] p-0.5 rounded cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
