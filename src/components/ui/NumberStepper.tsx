import { Minus, Plus } from 'lucide-react';

interface NumberStepperProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  ariaLabel: string;
  suffix?: string;
  className?: string;
}

export function NumberStepper({
  value,
  min,
  max,
  step = 1,
  onChange,
  ariaLabel,
  suffix,
  className = '',
}: NumberStepperProps) {
  const clamp = (next: number) => Math.max(min, Math.min(max, next));

  const decrement = () => {
    if (value > min) {
      onChange(clamp(value - step));
    }
  };

  const increment = () => {
    if (value < max) {
      onChange(clamp(value + step));
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
      event.preventDefault();
      increment();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
      event.preventDefault();
      decrement();
    } else if (event.key === 'Home') {
      event.preventDefault();
      onChange(min);
    } else if (event.key === 'End') {
      event.preventDefault();
      onChange(max);
    }
  };

  return (
    <div
      role="spinbutton"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      onKeyDown={handleKeyDown}
      className={`h-8 inline-flex items-center rounded-md border border-[var(--nd-border-strong)] bg-[var(--nd-bg)] overflow-hidden focus-visible:outline-none focus-visible:border-[var(--nd-accent)] focus-visible:ring-1 focus-visible:ring-[var(--nd-accent)] ${className}`}
    >
      <button
        type="button"
        onClick={decrement}
        disabled={value <= min}
        aria-label={`Disminuir ${ariaLabel}`}
        className="w-7 h-full flex items-center justify-center text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
      >
        <Minus className="w-3 h-3" />
      </button>

      <span className="px-2 min-w-[36px] text-center font-mono text-xs font-semibold tabular-nums text-[var(--nd-fg)] select-none">
        {value}
        {suffix ? ` ${suffix}` : ''}
      </span>

      <button
        type="button"
        onClick={increment}
        disabled={value >= max}
        aria-label={`Aumentar ${ariaLabel}`}
        className="w-7 h-full flex items-center justify-center text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
      >
        <Plus className="w-3 h-3" />
      </button>
    </div>
  );
}
