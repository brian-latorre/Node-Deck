import { memo } from 'react';
import { motion } from 'motion/react';

interface DotProgressBarProps {
  percent: number;
  dots?: number;
  tone?: 'accent' | 'ok' | 'warn';
  compact?: boolean;
}

export const DotProgressBar = memo(function DotProgressBar({
  percent,
  dots = 16,
  tone = 'accent',
  compact = false,
}: DotProgressBarProps) {
  const clamped = Math.max(0, Math.min(100, percent));
  const filledCount = Math.round((clamped / 100) * dots);

  const activeColor =
    tone === 'ok'
      ? 'var(--nd-ok)'
      : tone === 'warn'
        ? 'var(--nd-warn)'
        : 'var(--nd-accent)';

  const leadColor =
    tone === 'ok'
      ? 'var(--nd-ok)'
      : tone === 'warn'
        ? 'var(--nd-warn)'
        : 'var(--nd-dot-on)';

  return (
    <div
      className={`flex items-center ${compact ? 'gap-[3px]' : 'gap-1'}`}
      role="progressbar"
      aria-valuenow={Math.round(clamped)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      {Array.from({ length: dots }, (_, idx) => {
        const isFilled = idx < filledCount;
        const isLead = idx === filledCount - 1 && filledCount > 0;
        return (
          <motion.span
            key={idx}
            initial={false}
            animate={{
              scale: isLead ? 1.15 : 1,
              opacity: isFilled ? 1 : 0.38,
            }}
            transition={{ type: 'spring', stiffness: 380, damping: 28 }}
            className={`${compact ? 'w-1.5 h-1.5' : 'w-2 h-2'} rounded-[2px] block shrink-0`}
            style={{
              backgroundColor: isLead
                ? leadColor
                : isFilled
                  ? activeColor
                  : 'var(--nd-dot-off)',
            }}
          />
        );
      })}
    </div>
  );
});
