import { ShieldAlert, Check, X } from 'lucide-react';
import type { PendingApproval } from '../../types/nodedeck';

interface ApprovalBannerProps {
  approvals: PendingApproval[];
  onResolve: (approvalId: string, approved: boolean) => void;
}

export function ApprovalBanner({ approvals, onResolve }: ApprovalBannerProps) {
  if (approvals.length === 0) return null;

  const current = approvals[0];

  return (
    <div
      role="alertdialog"
      aria-label="Aprobación requerida para acción de agente"
      className="shrink-0 px-4 py-2 border-b border-amber-500/40 bg-amber-500/10 flex items-center justify-between gap-3"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <ShieldAlert className="w-4 h-4 text-[var(--nd-warn)] shrink-0" />
        <div className="text-xs min-w-0">
          <span className="font-semibold text-[var(--nd-fg)]">
            Aprobación nivel 2 ({current.action}):
          </span>{' '}
          <span className="text-[var(--nd-fg-muted)] font-mono">
            {current.summary}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => onResolve(current.id, false)}
          className="h-7 px-2.5 rounded-md border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] text-xs font-medium text-[var(--nd-fg)] hover:text-[var(--nd-err)] flex items-center gap-1 cursor-pointer whitespace-nowrap"
        >
          <X className="w-3.5 h-3.5" />
          <span>Rechazar</span>
        </button>
        <button
          type="button"
          onClick={() => onResolve(current.id, true)}
          className="h-7 px-3 rounded-md bg-[var(--nd-accent)] text-white text-xs font-semibold hover:brightness-110 flex items-center gap-1 cursor-pointer whitespace-nowrap"
        >
          <Check className="w-3.5 h-3.5" />
          <span>Aprobar</span>
        </button>
      </div>
    </div>
  );
}
