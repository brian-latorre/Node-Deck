import { Check } from 'lucide-react';

interface CheckboxProps {
  id?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
}

export function Checkbox({
  id,
  checked,
  onChange,
  label,
  ariaLabel,
  disabled = false,
  className = '',
}: CheckboxProps) {
  const toggle = () => {
    if (!disabled) {
      onChange(!checked);
    }
  };

  return (
    <button
      id={id}
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={ariaLabel || undefined}
      disabled={disabled}
      onClick={toggle}
      className={`w-full flex items-center justify-between gap-3 py-1.5 px-2.5 rounded-lg border border-[var(--nd-border)] hover:border-[var(--nd-border-strong)] bg-[var(--nd-bg)] text-left transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:border-[var(--nd-accent)] focus-visible:ring-1 focus-visible:ring-[var(--nd-accent)] ${className}`}
    >
      {label && (
        <span className="text-xs text-[var(--nd-fg)] font-medium select-none">
          {label}
        </span>
      )}
      <span
        aria-hidden="true"
        className={`w-4 h-4 rounded-[4px] border flex items-center justify-center shrink-0 transition-colors ${
          checked
            ? 'border-[var(--nd-accent)] bg-[var(--nd-accent)] text-white'
            : 'border-[var(--nd-border-strong)] bg-[var(--nd-surface)] text-transparent'
        }`}
      >
        <Check className="w-3 h-3 stroke-[2.75]" />
      </span>
    </button>
  );
}
