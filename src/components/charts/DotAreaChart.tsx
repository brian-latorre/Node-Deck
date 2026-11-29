import { memo, useState } from 'react';
import type { DailyTokenPoint } from '../../types/nodedeck';
import { formatTokenCompact } from '../../utils/projectFilter';

interface DotAreaChartProps {
  data: DailyTokenPoint[];
}

export const DotAreaChart = memo(function DotAreaChart({ data }: DotAreaChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const width = 280;
  const height = 96;
  const padX = 10;
  const padTop = 8;
  const padBottom = 18;
  const plotW = width - padX * 2;
  const plotH = height - padTop - padBottom;

  const cols = 28;
  const rows = 9;
  const maxVal = Math.max(...data.map((d) => d.tokens), 1);

  const sampleValueAt = (t: number): number => {
    if (data.length === 0) return 0;
    if (data.length === 1) return data[0].tokens;
    const scaled = t * (data.length - 1);
    const low = Math.floor(scaled);
    const high = Math.min(data.length - 1, low + 1);
    const frac = scaled - low;
    return data[low].tokens * (1 - frac) + data[high].tokens * frac;
  };

  const activeDay =
    hoveredIdx !== null ? data[hoveredIdx] : data[data.length - 1];

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-mono text-sm font-semibold tabular-nums text-[var(--nd-fg)]">
          {activeDay ? `${formatTokenCompact(activeDay.tokens)} tokens` : '0 tokens'}
        </span>
        <span className="text-[11px] text-[var(--nd-fg-muted)] tabular-nums">
          {activeDay
            ? `${activeDay.dayLabel} · ${activeDay.sessions} sesiones`
            : '7 días'}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-[96px] overflow-visible"
        role="img"
        aria-label="Tendencia semanal de tokens locales en matriz de puntos"
      >
        {/* Aligned dot-matrix grid */}
        {Array.from({ length: cols }, (_, c) => {
          const t = cols > 1 ? c / (cols - 1) : 0;
          const x = padX + t * plotW;
          const val = sampleValueAt(t);
          const ratio = val / maxVal;
          const filledRows = Math.round(ratio * rows);
          const dayIndex = Math.round(t * (data.length - 1));
          const isHighlightedCol = hoveredIdx === dayIndex;

          return Array.from({ length: rows }, (_, r) => {
            const rowFromBottom = rows - 1 - r;
            const y = padTop + (r / (rows - 1)) * plotH;
            const isBelowCurve = rowFromBottom < filledRows;
            const isCrest = rowFromBottom === filledRows - 1 && filledRows > 0;

            const fill = isCrest
              ? 'var(--nd-dot-on)'
              : isBelowCurve
                ? 'var(--nd-accent)'
                : 'var(--nd-dot-off)';

            const opacity = isCrest
              ? 1
              : isBelowCurve
                ? 0.35 + (rowFromBottom / rows) * 0.55
                : 0.32;

            return (
              <circle
                key={`${c}-${r}`}
                cx={x}
                cy={y}
                r={isCrest ? (isHighlightedCol ? 2.3 : 1.95) : isBelowCurve ? 1.55 : 1.1}
                fill={fill}
                opacity={isHighlightedCol && isBelowCurve ? 1 : opacity}
              />
            );
          });
        })}

        {/* Interactive day hit targets and bottom labels */}
        {data.map((point, idx) => {
          const sliceW = plotW / data.length;
          const xCenter =
            data.length > 1
              ? padX + (idx / (data.length - 1)) * plotW
              : padX + plotW / 2;
          const hitX = padX + idx * sliceW;
          const isActive = hoveredIdx === idx;

          return (
            <g key={point.dateIso}>
              <rect
                x={hitX}
                y={0}
                width={sliceW}
                height={height}
                fill="transparent"
                className="cursor-pointer"
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
              />
              <text
                x={xCenter}
                y={height - 2}
                textAnchor="middle"
                className="font-mono text-[9.5px] select-none"
                fill={isActive ? 'var(--nd-fg)' : 'var(--nd-fg-subtle)'}
                fontWeight={isActive ? 600 : 400}
              >
                {point.dayLabel}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
});
