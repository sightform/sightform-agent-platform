import * as React from "react";
import { cn } from "../lib/utils";
import { Chip } from "./Chip";

/**
 * Hero KPI.
 *   layout="hero"   (video): header row (label + legend + tools), then [number + delta + side stats] | chart.
 *   layout="inline" (still 1): label, then big regular-weight number with the delta chip to its right.
 * Number weight/colour come from the variant tokens (--lg-kpi-weight / --lg-kpi-color).
 */
export function StatCard({
  label,
  value,
  delta,
  deltaNote,
  legend,
  tools,
  stats,
  layout = "hero",
  className,
  children,
  ...props
}: Omit<React.HTMLAttributes<HTMLElement>, "children"> & {
  label: string;
  value: React.ReactNode;
  delta?: string;
  /** muted text after the delta, e.g. "vs last Wednesday" */
  deltaNote?: string;
  /** legend row next to the label (Chips with tone="legend") */
  legend?: React.ReactNode;
  /** right side of the header (chart-type icons, "Open run log" select) */
  tools?: React.ReactNode;
  /** small key/value stats under the number, e.g. [["Success rate","98.4%"]] */
  stats?: [string, string][];
  layout?: "hero" | "inline";
  children?: React.ReactNode;
}) {
  const number = (
<p className="lg-kpi">{value}</p>
  );

  if (layout === "inline") {
    return (
      <section className={cn("lg-card p-5", className)} {...props}>
        <h3 className="text-[19px] font-normal text-lg-ink">{label}</h3>
        <div className="mt-6 flex items-end gap-3">
          <div className="text-[86px]">{number}</div>
          {delta ? (
            <Chip tone="positive" size="lg" className="mb-3">
              {delta}
            </Chip>
          ) : null}
        </div>
        {children}
      </section>
    );
  }

  return (
    <section className={cn("lg-card p-5", className)} {...props}>
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h3 className="text-[13px] font-medium text-lg-ink">{label}</h3>
        {legend ? <div className="flex flex-wrap items-center gap-3">{legend}</div> : null}
        {tools ? <div className="ml-auto flex items-center gap-2">{tools}</div> : null}
      </header>
      <div className="mt-4 grid gap-6 md:grid-cols-[minmax(0,13rem)_minmax(0,1fr)]">
        <div>
          <div className="text-[68px]">{number}</div>
          {delta ? (
            <p className="mt-3 flex items-center gap-2 text-[11px] text-lg-muted">
              <Chip tone="accent" size="sm">{delta}</Chip>
              {deltaNote}
            </p>
          ) : null}
          {stats ? (
            <dl className="mt-6 grid gap-2.5 text-[11.5px]">
              {stats.map(([k, v]) => (
                <div key={k} className="flex items-center justify-between gap-4">
                  <dt className="text-lg-muted">{k}</dt>
                  <dd className="font-num text-lg-ink">{v}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
        {children ? <div className="min-w-0 self-end">{children}</div> : null}
      </div>
    </section>
  );
}
