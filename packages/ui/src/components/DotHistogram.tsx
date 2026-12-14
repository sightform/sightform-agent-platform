import * as React from "react";

/**
 * Stippled histogram. Two looks from the reference:
 *   look="columns" (video): dense stacked dots per column, lit up to `now`, faint after;
 *                           a thin "now" marker with a lime tag; optional x-axis labels.
 *   look="grid"    (simple): every slot drawn, lit ones dark.
 * Pure SVG, role="img" + summary. Put the real numbers in a table or list nearby.
 *
 * Density: the SVG scales to its width, so dot size = width / columns. Use 48-96 columns for a wide
 * hero chart (the video shows ~72). For hourly data, resample to 20-30 minute buckets rather than
 * passing 24 values (24 columns draws oversized dots).
 */
export function DotHistogram({
  values,
  summary,
  rows = 14,
  now,
  nowLabel,
  axis,
  look = "columns",
  className,
}: {
  /** 0..1 per column */
  values: number[];
  summary: string;
  rows?: number;
  /** column index of "now": columns after it render faint */
  now?: number;
  nowLabel?: string;
  /** labels spread evenly under the chart, e.g. ["00","04","08","12","16","20","24"] */
  axis?: string[];
  look?: "columns" | "grid";
  className?: string;
}) {
  const step = 9;
  const r = 3.1;
  const w = values.length * step;
  const chartH = rows * step;
  const axisH = axis ? 16 : 0;
  const tagH = nowLabel ? 18 : 0;
  const h = chartH + axisH + tagH;
  return (
    <svg role="img" aria-label={summary} viewBox={`0 0 ${w} ${h}`} className={className} preserveAspectRatio="xMidYMax meet">
      <g transform={`translate(0 ${tagH})`}>
        {values.map((v, col) => {
          const lit = Math.max(1, Math.round(v * rows));
          const future = now !== undefined && col > now;
          return Array.from({ length: rows }, (_, row) => {
            const on = rows - row <= lit;
            if (look === "columns" && !on && !future) return null;
            const opacity = future ? (on ? 0.22 : 0) : on ? 1 : 0.12;
            if (!opacity) return null;
            return (
              <rect
                key={`${col}-${row}`}
                x={col * step + step / 2 - r}
                y={row * step + step / 2 - r}
                width={r * 2}
                height={r * 2}
                rx={r * 0.55}
                fill="var(--lg-dot)"
                opacity={opacity}
              />
            );
          });
        })}
        {now !== undefined ? (
          <line
            x1={now * step + step}
            x2={now * step + step}
            y1={-tagH + 14}
            y2={chartH}
            stroke="var(--lg-ink)"
            strokeWidth={0.8}
          />
        ) : null}
      </g>
      {now !== undefined && nowLabel ? (
        <g transform={`translate(${now * step + step} 0)`}>
          <rect x={-22} y={0} width={44} height={13} rx={6.5} fill="var(--lg-chip-dark)" />
          <circle cx={-15} cy={6.5} r={2.2} fill="var(--lg-accent)" />
          <text x={3} y={9.2} textAnchor="middle" fontSize={7} fill="var(--lg-chip-dark-ink)" fontFamily="var(--lg-font-num)">
            {nowLabel}
          </text>
        </g>
      ) : null}
      {axis
        ? axis.map((t, i) => (
            <text
              key={t + i}
              x={(i / (axis.length - 1)) * (w - step) + step / 2}
              y={h - 3}
              textAnchor="middle"
              fontSize={7}
              fill="var(--lg-ink-muted)"
              fontFamily="var(--lg-font-num)"
            >
              {t}
            </text>
          ))
        : null}
    </svg>
  );
}

/** Tiny horizontal bar sparkline used in the video's Workflows list (gray blocks). */
export function MiniBars({ values, summary, className }: { values: number[]; summary: string; className?: string }) {
  const w = values.length * 5;
  return (
    <svg role="img" aria-label={summary} viewBox={`0 0 ${w} 12`} className={className} preserveAspectRatio="none">
      {values.map((v, i) => (
        <rect key={i} x={i * 5} y={12 - Math.max(2, v * 12)} width={4} height={Math.max(2, v * 12)} rx={0.8} fill="var(--lg-ink)" opacity={0.28 + v * 0.45} />
      ))}
    </svg>
  );
}
