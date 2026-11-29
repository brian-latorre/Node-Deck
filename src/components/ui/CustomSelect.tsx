import { useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, ChevronDown } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
  meta?: string;
}

interface CustomSelectProps {
  id?: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  className?: string;
  menuWidthClass?: string;
  size?: 'sm' | 'md';
}

export function CustomSelect({
  id,
  value,
  options,
  onChange,
  ariaLabel,
  className = '',
  menuWidthClass = 'min-w-[210px]',
  size = 'sm',
}: CustomSelectProps) {
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(() =>
    Math.max(
      0,
      options.findIndex((opt) => opt.value === value)
    )
  );
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listboxId = useId();

  const selectedIndex = options.findIndex((opt) => opt.value === value);
  const selectedOption = options[selectedIndex] ?? options[0];

  useEffect(() => {
    if (!open) return;
    const currentIdx = options.findIndex((opt) => opt.value === value);
    setHighlightedIndex(currentIdx >= 0 ? currentIdx : 0);
  }, [open, value, options]);

  useEffect(() => {
    if (!open) return;

    const handleOutsideClick = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };

    const handleGlobalEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleGlobalEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleGlobalEsc);
    };
  }, [open]);

  const commitSelection = (nextValue: string) => {
    onChange(nextValue);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (options.length === 0) return;

    if (!open) {
      if (
        event.key === 'ArrowDown' ||
        event.key === 'ArrowUp' ||
        event.key === 'Enter' ||
        event.key === ' '
      ) {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlightedIndex((prev) => (prev + 1) % options.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlightedIndex((prev) => (prev - 1 + options.length) % options.length);
    } else if (event.key === 'Home') {
      event.preventDefault();
      setHighlightedIndex(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setHighlightedIndex(options.length - 1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      const target = options[highlightedIndex];
      if (target) {
        commitSelection(target.value);
      }
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  };

  const heightClass = size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-9 px-3 text-xs';

  return (
    <div ref={containerRef} className={`relative inline-block ${className}`}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleKeyDown}
        className={`${heightClass} w-full rounded-md border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] hover:bg-[var(--nd-surface-muted)] text-[var(--nd-fg)] font-semibold flex items-center justify-between gap-2 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:border-[var(--nd-accent)] focus-visible:ring-1 focus-visible:ring-[var(--nd-accent)]`}
      >
        <span className="truncate">{selectedOption?.label ?? ''}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[var(--nd-fg-muted)] shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.ul
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            initial={{ opacity: 0, y: 4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 3, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 460, damping: 32 }}
            className={`absolute left-0 top-[calc(100%+4px)] ${menuWidthClass} max-h-60 overflow-y-auto nd-scroll rounded-lg border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] shadow-xl p-1 z-50`}
          >
            {options.map((opt, index) => {
              const isSelected = opt.value === value;
              const isHighlighted = index === highlightedIndex;
              return (
                <li key={opt.value} role="option" aria-selected={isSelected}>
                  <button
                    type="button"
                    onMouseEnter={() => setHighlightedIndex(index)}
                    onClick={() => commitSelection(opt.value)}
                    className={`w-full px-2.5 py-1.5 rounded-md text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isHighlighted
                        ? 'bg-[var(--nd-surface-muted)] text-[var(--nd-fg)]'
                        : 'text-[var(--nd-fg-muted)] hover:text-[var(--nd-fg)]'
                    }`}
                  >
                    <span
                      className={`truncate ${
                        isSelected
                          ? 'font-semibold text-[var(--nd-fg)]'
                          : 'font-medium'
                      }`}
                    >
                      {opt.label}
                    </span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      {opt.meta && (
                        <span className="font-mono text-[10px] tabular-nums text-[var(--nd-fg-subtle)]">
                          {opt.meta}
                        </span>
                      )}
                      <span className="w-3.5 h-3.5 flex items-center justify-center">
                        {isSelected && (
                          <Check className="w-3.5 h-3.5 text-[var(--nd-accent)]" />
                        )}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}
