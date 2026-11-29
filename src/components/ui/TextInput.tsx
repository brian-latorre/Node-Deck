import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface TextInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  leftIcon?: ReactNode;
  mono?: boolean;
  size?: 'sm' | 'md' | 'lg';
  clearable?: boolean;
  onClear?: () => void;
  containerClassName?: string;
}

export const TextInput = forwardRef<HTMLInputElement, TextInputProps>(
  function TextInput(
    {
      leftIcon,
      mono = false,
      size = 'md',
      clearable = false,
      onClear,
      value,
      className = '',
      containerClassName = '',
      ...rest
    },
    ref
  ) {
    const heightClass =
      size === 'sm' ? 'h-8' : size === 'lg' ? 'h-10' : 'h-9';
    const showClear =
      clearable &&
      typeof value === 'string' &&
      value.length > 0 &&
      typeof onClear === 'function';

    return (
      <div
        className={`relative flex items-center ${heightClass} rounded-lg border border-[var(--nd-border-strong)] bg-[var(--nd-bg)] transition-colors focus-within:border-[var(--nd-accent)] focus-within:ring-1 focus-within:ring-[var(--nd-accent)] ${containerClassName}`}
      >
        {leftIcon && (
          <span className="pl-2.5 pr-1 flex items-center text-[var(--nd-fg-subtle)] shrink-0 pointer-events-none">
            {leftIcon}
          </span>
        )}
        <input
          ref={ref}
          type="text"
          value={value}
          className={`w-full h-full bg-transparent text-xs text-[var(--nd-fg)] placeholder:text-[var(--nd-fg-subtle)] focus:outline-none ${
            leftIcon ? 'pl-1' : 'pl-3'
          } ${showClear ? 'pr-7' : 'pr-3'} ${mono ? 'font-mono' : ''} ${className}`}
          {...rest}
        />
        {showClear && (
          <button
            type="button"
            onClick={onClear}
            aria-label="Limpiar texto"
            className="absolute right-1.5 w-5 h-5 rounded flex items-center justify-center text-[var(--nd-fg-subtle)] hover:text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] transition-colors cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>
    );
  }
);
