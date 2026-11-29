import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Copy, X } from 'lucide-react';
import type { RegisterScriptPayload } from '../../types/nodedeck';
import {
  buildManifestSnippet,
  validateScriptDraft,
} from '../../utils/manifestBuilder';

interface RegisterScriptModalProps {
  open: boolean;
  onClose: () => void;
  onRegister: (payload: RegisterScriptPayload) => Promise<void>;
}

const INITIAL_DRAFT: RegisterScriptPayload = {
  name: '',
  command: '',
  cwd: 'C:\\Dev\\Development',
  autoStart: false,
};

export function RegisterScriptModal({
  open,
  onClose,
  onRegister,
}: RegisterScriptModalProps) {
  const [draft, setDraft] = useState<RegisterScriptPayload>(INITIAL_DRAFT);
  const [errors, setErrors] = useState<
    Partial<Record<'name' | 'command' | 'cwd', string>>
  >({});
  const [submitting, setSubmitting] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [open, onClose]);

  const manifestSnippet = buildManifestSnippet(draft);

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(manifestSnippet);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validation = validateScriptDraft(draft);
    if (!validation.valid) {
      setErrors(validation.errors);
      return;
    }

    setErrors({});
    setSubmitting(true);
    try {
      await onRegister(draft);
      setDraft(INITIAL_DRAFT);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/60 backdrop-blur-[2px]"
          />

          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="register-script-title"
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 380, damping: 28 }}
            className="relative z-10 w-full max-w-2xl rounded-xl border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-[var(--nd-border)] flex items-center justify-between gap-3">
              <div>
                <h2
                  id="register-script-title"
                  className="text-sm font-semibold text-[var(--nd-fg)]"
                >
                  Registrar script local
                </h2>
                <p className="text-xs text-[var(--nd-fg-muted)]">
                  Agrega el proceso al panel y genera nodedeck.manifest.json.
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Cerrar modal"
                className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSubmit}
              className="p-5 grid grid-cols-1 md:grid-cols-12 gap-5"
            >
              {/* Left form */}
              <div className="md:col-span-6 space-y-3.5">
                <div>
                  <label
                    htmlFor="script-name-input"
                    className="block text-xs font-medium text-[var(--nd-fg)] mb-1"
                  >
                    Nombre del servicio
                  </label>
                  <input
                    id="script-name-input"
                    type="text"
                    value={draft.name}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, name: e.target.value }))
                    }
                    placeholder="Ej. Packwiz Auto Sync"
                    className="w-full h-9 px-3 rounded-lg border border-[var(--nd-border-strong)] bg-[var(--nd-bg)] text-xs text-[var(--nd-fg)] placeholder:text-[var(--nd-fg-subtle)] focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
                  />
                  {errors.name && (
                    <p className="mt-1 text-[11px] text-[var(--nd-err)]">
                      {errors.name}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="script-cmd-input"
                    className="block text-xs font-medium text-[var(--nd-fg)] mb-1"
                  >
                    Comando
                  </label>
                  <input
                    id="script-cmd-input"
                    type="text"
                    value={draft.command}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, command: e.target.value }))
                    }
                    placeholder="python sync.py --watch"
                    className="w-full h-9 px-3 rounded-lg border border-[var(--nd-border-strong)] bg-[var(--nd-bg)] font-mono text-xs text-[var(--nd-fg)] placeholder:text-[var(--nd-fg-subtle)] focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
                  />
                  {errors.command && (
                    <p className="mt-1 text-[11px] text-[var(--nd-err)]">
                      {errors.command}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="script-cwd-input"
                    className="block text-xs font-medium text-[var(--nd-fg)] mb-1"
                  >
                    Directorio (cwd)
                  </label>
                  <input
                    id="script-cwd-input"
                    type="text"
                    value={draft.cwd}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, cwd: e.target.value }))
                    }
                    placeholder="C:\Dev\Development\mi-script"
                    className="w-full h-9 px-3 rounded-lg border border-[var(--nd-border-strong)] bg-[var(--nd-bg)] font-mono text-xs text-[var(--nd-fg)] placeholder:text-[var(--nd-fg-subtle)] focus-visible:outline-2 focus-visible:outline-[var(--nd-accent)]"
                  />
                  {errors.cwd && (
                    <p className="mt-1 text-[11px] text-[var(--nd-err)]">
                      {errors.cwd}
                    </p>
                  )}
                </div>

                <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer">
                  <span className="text-xs text-[var(--nd-fg)]">
                    Iniciar al abrir NodeDeck (autoStart)
                  </span>
                  <input
                    type="checkbox"
                    checked={draft.autoStart}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        autoStart: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 accent-[var(--nd-accent)] cursor-pointer"
                  />
                </label>
              </div>

              {/* Right manifest preview */}
              <div className="md:col-span-6 flex flex-col">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="font-mono text-[11px] font-medium text-[var(--nd-fg-muted)]">
                    nodedeck.manifest.json
                  </span>
                  <button
                    type="button"
                    onClick={handleCopySnippet}
                    className="h-6 px-2 rounded border border-[var(--nd-border)] text-[11px] text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] flex items-center gap-1 cursor-pointer"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3 h-3 text-[var(--nd-ok)]" />
                        <span>Copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copiar</span>
                      </>
                    )}
                  </button>
                </div>

                <pre className="flex-1 p-3 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-bg)] font-mono text-[11px] leading-relaxed text-[var(--nd-fg-muted)] overflow-auto max-h-56 nd-scroll select-text">
                  {manifestSnippet}
                </pre>
              </div>

              <div className="md:col-span-12 pt-3 border-t border-[var(--nd-border)] flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-8 px-3.5 rounded-lg border border-[var(--nd-border-strong)] text-xs font-medium text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="h-8 px-4 rounded-lg bg-[var(--nd-accent)] text-white text-xs font-semibold hover:brightness-110 disabled:opacity-50 cursor-pointer"
                >
                  Guardar script
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
