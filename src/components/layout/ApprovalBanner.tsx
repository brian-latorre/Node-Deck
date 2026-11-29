import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ShieldAlert, Check, X, Clock } from 'lucide-react';
import type { PendingApproval } from '../../types/nodedeck';
import { DotProgressBar } from '../charts/DotProgressBar';

interface ApprovalBannerProps {
  approvals: PendingApproval[];
  onResolve: (approvalId: string, approved: boolean) => Promise<void> | void;
  onExpire?: (approvalId: string) => void;
}

const ACTION_TITLES_ES: Record<string, string> = {
  restart_ai_client: 'Agente solicita reiniciar cliente MCP',
  register_script: 'Comando fuera de raíz permitida',
  toggle_idle_guard: 'Agente solicita activar guardia de apagado',
  project_action: 'Acción solicitada fuera de C:\\Dev',
  service_action: 'Agente solicita controlar servicio fuera de raíz',
};

function computeRemainingMs(approval: PendingApproval, nowMs: number): {
  remainingMs: number;
  totalMs: number;
} {
  const createdMs = Date.parse(approval.createdAt);
  const expiresMs = Date.parse(approval.expiresAt);
  if (Number.isFinite(expiresMs)) {
    const totalMs =
      Number.isFinite(createdMs) && expiresMs > createdMs
        ? Math.max(5000, expiresMs - createdMs)
        : 30000;
    return {
      remainingMs: Math.max(0, expiresMs - nowMs),
      totalMs,
    };
  }
  return { remainingMs: 30000, totalMs: 30000 };
}

export function ApprovalBanner({
  approvals,
  onResolve,
  onExpire,
}: ApprovalBannerProps) {
  const current = approvals[0] ?? null;
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const expiredNotifiedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!current) return;
    setNowMs(Date.now());
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 250);
    return () => clearInterval(interval);
  }, [current?.id]);

  const { remainingMs, totalMs } = current
    ? computeRemainingMs(current, nowMs)
    : { remainingMs: 0, totalMs: 30000 };

  const remainingSeconds = Math.ceil(remainingMs / 1000);
  const isExpired = Boolean(current) && remainingMs <= 0;
  const progressPercent = totalMs > 0 ? (remainingMs / totalMs) * 100 : 0;

  useEffect(() => {
    if (!current || !isExpired) return;
    if (expiredNotifiedRef.current.has(current.id)) return;
    expiredNotifiedRef.current.add(current.id);
    const timer = setTimeout(() => {
      onExpire?.(current.id);
    }, 1100);
    return () => clearTimeout(timer);
  }, [current, isExpired, onExpire]);

  const handleDecision = async (approved: boolean) => {
    if (!current || resolvingId === current.id || isExpired) return;
    setResolvingId(current.id);
    try {
      await onResolve(current.id, approved);
    } finally {
      setResolvingId(null);
    }
  };

  const titleEs = current
    ? ACTION_TITLES_ES[current.action] ?? `Agente solicita ejecutar ${current.action}`
    : '';

  return (
    <div className="fixed top-[132px] right-4 z-40 w-[392px] max-w-[calc(100vw-2rem)] pointer-events-none">
      <AnimatePresence mode="popLayout">
        {current && (
          <motion.div
            key={current.id}
            role="alertdialog"
            aria-label="Aprobación requerida para acción de agente"
            initial={{ opacity: 0, y: -10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            className="pointer-events-auto rounded-xl border border-amber-500/50 bg-[var(--nd-surface)] shadow-xl p-3.5 space-y-2.5"
          >
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-start gap-2 min-w-0">
                <ShieldAlert className="w-4 h-4 text-[var(--nd-warn)] shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-semibold text-[var(--nd-fg)] leading-tight">
                      {titleEs}
                    </span>
                    {approvals.length > 1 && (
                      <span className="text-[10.5px] font-mono tabular-nums text-[var(--nd-warn)]">
                        (1/{approvals.length})
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] font-mono text-[var(--nd-fg-muted)] break-words leading-snug">
                    {current.summary}
                  </p>
                </div>
              </div>

              <span className="text-[11px] font-mono tabular-nums text-[var(--nd-warn)] flex items-center gap-1 shrink-0">
                <Clock className="w-3 h-3" />
                {isExpired ? '0s' : `${remainingSeconds}s`}
              </span>
            </div>

            <div className="flex items-center justify-between gap-3">
              <DotProgressBar
                percent={progressPercent}
                dots={22}
                tone="warn"
                compact
              />
              <span className="text-[10.5px] font-mono text-[var(--nd-fg-subtle)] shrink-0">
                {isExpired ? 'Expirada (rechazada)' : 'Nivel 2'}
              </span>
            </div>

            <div className="flex items-center justify-end gap-1.5 pt-0.5">
              <button
                type="button"
                disabled={resolvingId === current.id || isExpired}
                onClick={() => void handleDecision(false)}
                className="h-7 px-2.5 rounded-md border border-[var(--nd-border-strong)] bg-[var(--nd-bg)] text-xs font-medium text-[var(--nd-fg)] hover:text-[var(--nd-err)] hover:border-red-500/40 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
              >
                <X className="w-3.5 h-3.5" />
                <span>Rechazar</span>
              </button>
              <button
                type="button"
                disabled={resolvingId === current.id || isExpired}
                onClick={() => void handleDecision(true)}
                className="h-7 px-3 rounded-md bg-[var(--nd-accent)] text-white text-xs font-semibold hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1 cursor-pointer whitespace-nowrap transition"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Aprobar</span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
