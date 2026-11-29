import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import type { ToastMessage } from '../../types/nodedeck';

interface ToastStackProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm pointer-events-none"
    >
      <AnimatePresence initial={false}>
        {toasts.map((toast) => {
          const borderTone =
            toast.tone === 'success'
              ? 'border-emerald-500/40'
              : toast.tone === 'warn'
                ? 'border-amber-500/45'
                : toast.tone === 'error'
                  ? 'border-red-500/45'
                  : 'border-[var(--nd-border-strong)]';

          return (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, y: 12, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 380, damping: 28 }}
              className={`pointer-events-auto px-3 py-2 rounded-lg border ${borderTone} bg-[var(--nd-surface)] text-xs text-[var(--nd-fg)] shadow-lg flex items-center justify-between gap-3`}
            >
              <span className="leading-snug">{toast.message}</span>
              <button
                type="button"
                onClick={() => onDismiss(toast.id)}
                aria-label="Cerrar aviso"
                className="text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] p-0.5 rounded cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
