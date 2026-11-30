import type { LocalTelemetry } from '../../types/nodedeck';
import { formatTokenCompact } from '../../utils/projectFilter';
import { DotAreaChart } from '../../components/charts/DotAreaChart';
import { DotRingGauge } from '../../components/charts/DotRingGauge';
import { DotVelocityBars } from '../../components/charts/DotVelocityBars';

interface TelemetryRowProps {
  telemetry: LocalTelemetry;
}

export function TelemetryRow({ telemetry }: TelemetryRowProps) {
  const dailyPct =
    telemetry.dailySoftTarget > 0
      ? Math.round((telemetry.todayTokens / telemetry.dailySoftTarget) * 100)
      : 0;

  return (
    <section
      aria-label="Telemetría local"
      className="grid grid-cols-1 md:grid-cols-3 gap-3.5"
    >
      {/* Card 1: Weekly Trend */}
      <article className="rounded-2xl border border-[var(--nd-border)] bg-[var(--nd-surface)] p-4 flex flex-col justify-between gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold text-[var(--nd-fg)]">
            Tendencia semanal
          </h2>
          <span
            className="font-mono text-[10.5px] text-[var(--nd-fg-subtle)] truncate max-w-[130px]"
            title={telemetry.sourceFile}
          >
            JSONL
          </span>
        </div>
        <DotAreaChart data={telemetry.weeklyTrend} />
      </article>

      {/* Card 2: Today's Metric Focus (subtle plum-rose ambient radial glow) */}
      <article className="rounded-2xl border border-[var(--nd-border)] bg-[var(--nd-surface)] nd-metric-glow p-4 flex flex-col justify-between gap-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold text-[var(--nd-fg)]">
            Actividad de hoy
          </h2>
          <span className="font-mono text-[11px] tabular-nums text-[var(--nd-fg-muted)]">
            Meta {formatTokenCompact(telemetry.dailySoftTarget)}
          </span>
        </div>

        <div className="flex items-center gap-4">
          <DotRingGauge
            value={telemetry.todayTokens}
            target={telemetry.dailySoftTarget}
            size={108}
            totalDots={36}
            centerLabel={`${dailyPct}%`}
            centerSublabel={formatTokenCompact(telemetry.todayTokens)}
          />

          <dl className="flex-1 space-y-2 text-xs min-w-0">
            <div className="flex items-baseline justify-between gap-2 border-b border-[var(--nd-border)] pb-1.5">
              <dt className="text-[var(--nd-fg-muted)]">Sesiones</dt>
              <dd className="font-mono font-semibold tabular-nums text-[var(--nd-fg)]">
                {telemetry.activeSessionsToday}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-2 border-b border-[var(--nd-border)] pb-1.5">
              <dt className="text-[var(--nd-fg-muted)]">Tools</dt>
              <dd className="font-mono font-semibold tabular-nums text-[var(--nd-fg)]">
                {telemetry.activeToolsCount}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-[var(--nd-fg-muted)] shrink-0">Modelo</dt>
              <dd
                className="font-mono text-[11px] text-[var(--nd-fg)] truncate"
                title={telemetry.topModel}
              >
                {telemetry.topModel}
              </dd>
            </div>
          </dl>
        </div>
      </article>

      {/* Card 3: Intraday Velocity */}
      <article className="rounded-2xl border border-[var(--nd-border)] bg-[var(--nd-surface)] p-4 flex flex-col justify-between gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold text-[var(--nd-fg)]">
            Velocidad intradía
          </h2>
          <span className="font-mono text-[11px] text-[var(--nd-fg-muted)]">
            24h
          </span>
        </div>
        <DotVelocityBars data={telemetry.intradayVelocity} />
      </article>
    </section>
  );
}
