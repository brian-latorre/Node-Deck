import { memo, useState } from 'react';
import type { HourlyVelocityPoint } from '../../types/nodedeck';
import { formatTokenCompact } from '../../utils/projectFilter';

interface DotVelocityBarsProps {
  data: HourlyVelocityPoint[];
}

export const DotVelocityBars = memo(function DotVelocityBars({ data }: DotVelocityBarsProps) {
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);

  const width = 280;
  const height = 96;
  const padX = 8;
  const padTop = 8;
  const padBottom = 18;
  const plotW = width - padX * 2;
  const plotH = height - padTop - padBottom;
  const maxDots = 8;
  const maxTokens = Math.max(...data.map((d) => d.tokens), 1);

  const peakPoint = data.reduce(
    (best, cur) => (cur.tokens > best.tokens ? cur : best),
    data[0] ?? { hour: 0, label: '00h', tokens: 0, activeTools: 0 }
  );

  const activePoint =
    hoveredHour !== null
      ? data.find((d) => d.hour === hoveredHour) ?? peakPoint
      : peakPoint;

  const colStep = data.length > 1 ? plotW / (data.length - 1) : plotW;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-mono text-sm font-semibold tabular-nums text-[var(--nd-fg)]">
          {formatTokenCompact(activePoint.tokens)} / h
        </span>
        <span className="text-[11px] text-[var(--nd-fg-muted)] tabular-nums">
          {hoveredHour !== null ? activePoint.label : `Pico ${peakPoint.label}`} · {activePoint.activeTools} tools
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-[96px] overflow-visible"
        role="img"
        aria-label="Velocidad intradía de 24 horas en columnas de puntos"
      >
        {data.map((point, idx) => {
          const x = padX + idx * colStep;
          const litDots =
            point.tokens > 0
              ? Math.max(1, Math.round((point.tokens / maxTokens) * maxDots))
              : 0;
          const isHovered = hoveredHour === point.hour;

          return (
            <g key={point.hour}>
              {Array.from({ length: maxDots }, (_, rowIdx) => {
                const fromBottom = maxDots - 1 - rowIdx;
                const y = padTop + (rowIdx / (maxDots - 1)) * plotH;
                const isLit = fromBottom < litDots;
                const isTopLit = fromBottom === litDots - 1 && litDots > 0;

                return (
                  <circle
                    key={rowIdx}
                    cx={x}
                    cy={y}
                    r={isTopLit ? (isHovered ? 2.5 : 2.1) : isLit ? 1.8 : 1.15}
                    fill={
                      isTopLit
                        ? 'var(--nd-dot-on)'
                        : isLit
                          ? 'var(--nd-accent)'
                          : 'var(--nd-dot-off)'
                    }
                    opacity={
                      isLit
                        ? isHovered
                          ? 1
                          : 0.45 + (fromBottom / maxDots) * 0.55
                        : 0.28
                    }
                  />
                );
              })}

              <rect
                x={x - colStep / 2}
                y={0}
                width={Math.max(colStep, 10)}
                height={height}
                fill="transparent"
                className="cursor-pointer"
                onMouseEnter={() => setHoveredHour(point.hour)}
                onMouseLeave={() => setHoveredHour(null)}
              />

              {point.hour % 6 === 0 && (
                <text
                  x={x}
                  y={height - 2}
                  textAnchor="middle"
                  className="font-mono text-[9.5px] select-none"
                  fill={isHovered ? 'var(--nd-fg)' : 'var(--nd-fg-subtle)'}
                >
                  {point.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
});
