import { memo } from 'react';
import { motion } from 'motion/react';

interface DotRingGaugeProps {
  value: number;
  target: number;
  size?: number;
  totalDots?: number;
  centerLabel: string;
  centerSublabel: string;
}

export const DotRingGauge = memo(function DotRingGauge({
  value,
  target,
  size = 112,
  totalDots = 36,
  centerLabel,
  centerSublabel,
}: DotRingGaugeProps) {
  const ratio = target > 0 ? Math.min(1, Math.max(0, value / target)) : 0;
  const activeCount = Math.round(ratio * totalDots);
  const center = size / 2;
  const outerRadius = center - 8;
  const innerRadius = center - 16;

  const dots = Array.from({ length: totalDots }, (_, idx) => {
    const angleDeg = -90 + (idx * 360) / totalDots;
    const angleRad = (angleDeg * Math.PI) / 180;
    const isActive = idx < activeCount;

    const xOuter = center + outerRadius * Math.cos(angleRad);
    const yOuter = center + outerRadius * Math.sin(angleRad);
    const xInner = center + innerRadius * Math.cos(angleRad);
    const yInner = center + innerRadius * Math.sin(angleRad);

    return {
      idx,
      isActive,
      xOuter,
      yOuter,
      xInner,
      yInner,
      isLead: idx === Math.max(0, activeCount - 1) && activeCount > 0,
    };
  });

  return (
    <div
      className="relative flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`Progreso diario: ${Math.round(ratio * 100)} por ciento`}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="overflow-visible"
      >
        {dots.map((dot) => (
          <g key={dot.idx}>
            <motion.circle
              cx={dot.xOuter}
              cy={dot.yOuter}
              r={dot.isLead ? 2.6 : dot.isActive ? 2.15 : 1.55}
              initial={false}
              animate={{
                opacity: dot.isActive ? 1 : 0.45,
                scale: dot.isLead ? 1.1 : 1,
              }}
              transition={{ type: 'spring', stiffness: 380, damping: 28 }}
              fill={
                dot.isLead
                  ? 'var(--nd-dot-on)'
                  : dot.isActive
                    ? 'var(--nd-accent)'
                    : 'var(--nd-dot-off)'
              }
            />
            {dot.idx % 2 === 0 && (
              <circle
                cx={dot.xInner}
                cy={dot.yInner}
                r={1.15}
                fill={dot.isActive ? 'var(--nd-dot-mid)' : 'var(--nd-dot-off)'}
                opacity={dot.isActive ? 0.72 : 0.3}
              />
            )}
          </g>
        ))}
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
        <span className="font-mono text-base font-semibold tracking-tight tabular-nums text-[var(--nd-fg)]">
          {centerLabel}
        </span>
        <span className="text-[11px] font-medium text-[var(--nd-fg-muted)] tabular-nums">
          {centerSublabel}
        </span>
      </div>
    </div>
  );
});
