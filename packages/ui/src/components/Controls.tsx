"use client";

import * as React from "react";
import { cn } from "../lib/utils";

/* ------------------------------------------------------------------ */
/* Toggle (still 2): clear lens track + glossy sphere thumb.            */
/* On = blue sphere, off = white sphere. The source image draws the on  */
/* thumb on the LEFT (an AI artifact); we keep platform semantics      */
/* (on = right) and match the rendering. See fidelity-rubric.md.       */
/* ------------------------------------------------------------------ */
export function Toggle({
  checked,
  defaultChecked,
  onCheckedChange,
  label,
  showLabel,
  className,
}: {
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (v: boolean) => void;
  label: string;
  /** Visible caption under the toggle, like "Notifications" in still 2. */
  showLabel?: boolean;
  className?: string;
}) {
  const [inner, setInner] = React.useState(defaultChecked ?? false);
  const on = checked ?? inner;
  const flip = () => {
    const next = !on;
    if (checked === undefined) setInner(next);
    onCheckedChange?.(next);
  };
  return (
    <span className={cn("inline-flex flex-col items-center gap-1.5", className)}>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={showLabel ? undefined : label}
        aria-labelledby={undefined}
        onClick={flip}
        className="lg-glass lg-thick lg-transition relative h-11 w-[78px] rounded-pill bg-lg-tile"
      >
        <span
          aria-hidden="true"
          className="lg-sphere lg-transition absolute top-1/2 size-[34px] -translate-y-1/2"
          style={
            {
              left: on ? "calc(100% - 38px)" : "4px",
              ["--lg-sphere" as string]: on ? "var(--lg-accent)" : "#f3f3f4",
            } as React.CSSProperties
          }
        />
      </button>
      {showLabel ? <span className="text-[12px] text-lg-ink">{label}</span> : null}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* SegmentedControl                                                    */
/*   tint  - still 2 "Today | Week": selected half is soft blue glass   */
/*   text  - still 2 "Home | Library | Profile": thin separators, first */
/*           separator in accent blue                                   */
/*   chips - video "Today / 7 days / 30 days": selected = raised chip,  */
/*           others are quiet text                                      */
/* ------------------------------------------------------------------ */
export function SegmentedControl({
  options,
  value,
  defaultValue,
  onValueChange,
  look = "chips",
  label,
  className,
}: {
  options: string[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (v: string) => void;
  look?: "tint" | "text" | "chips";
  label: string;
  className?: string;
}) {
  const [inner, setInner] = React.useState(defaultValue ?? options[0]);
  const current = value ?? inner;
  const pick = (v: string) => {
    if (value === undefined) setInner(v);
    onValueChange?.(v);
  };
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = options[(i + d + options.length) % options.length];
    pick(next);
    (e.currentTarget.parentElement?.querySelectorAll("[role=radio]")[options.indexOf(next)] as HTMLElement)?.focus();
  };

  if (look === "chips") {
    return (
      <div role="radiogroup" aria-label={label} className={cn("flex flex-wrap items-center gap-1", className)}>
        {options.map((o, i) => {
          const sel = o === current;
          return (
            <button
              key={o}
              type="button"
              role="radio"
              aria-checked={sel}
              tabIndex={sel ? 0 : -1}
              onClick={() => pick(o)}
              onKeyDown={(e) => onKey(e, i)}
              className={cn(
                "lg-transition h-8 whitespace-nowrap rounded-pill px-3.5 text-[12.5px] font-medium",
                sel ? "lg-raised text-lg-ink" : "border border-transparent text-lg-muted hover:text-lg-ink",
              )}
            >
              {o}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn("lg-glass lg-thick flex h-[60px] items-stretch overflow-hidden rounded-pill p-[3px]", className)}
    >
      {options.map((o, i) => {
        const sel = o === current;
        return (
          <React.Fragment key={o}>
            {look === "text" && i > 0 ? (
              <span
                aria-hidden="true"
                className="my-auto h-6 w-px"
                style={{ background: i === 1 ? "var(--lg-accent-bright)" : "rgb(0 0 0 / 0.18)" }}
              />
            ) : null}
            <button
              type="button"
              role="radio"
              aria-checked={sel}
              tabIndex={sel ? 0 : -1}
              onClick={() => pick(o)}
              onKeyDown={(e) => onKey(e, i)}
              className={cn(
                "lg-transition relative flex-1 px-5 text-[19px] text-lg-ink",
                look === "tint" && (sel ? "lg-tint-soft rounded-l-pill" : "bg-white/35 rounded-r-pill"),
                look === "text" && "px-4",
              )}
            >
              {o}
            </button>
          </React.Fragment>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* SearchField: recessed lens pill (still 2), compact pill (still 1 /   */
/* video sidebar).                                                     */
/* ------------------------------------------------------------------ */
export const SearchField = React.forwardRef<
  HTMLInputElement,
  Omit<React.InputHTMLAttributes<HTMLInputElement>, "size"> & { label: string; size?: "sm" | "lg"; icon?: React.ReactNode; kbd?: string }
>(({ label, size = "sm", icon, kbd, className, ...props }, ref) => (
  <label
    className={cn(
      "lg-recessed flex items-center gap-2.5 rounded-pill text-lg-muted",
      size === "lg" ? "h-[86px] px-7 text-[22px] [&_svg]:size-7" : "h-9 px-3 text-[13px] [&_svg]:size-4",
      className,
    )}
  >
    <span className="sr-only">{label}</span>
    {icon ? <span aria-hidden="true" className="inline-flex [&_svg]:stroke-[1.6]">{icon}</span> : null}
    <input
      ref={ref}
      type="search"
      className="min-w-0 flex-1 bg-transparent text-lg-ink outline-none placeholder:text-lg-muted"
      {...props}
    />
    {kbd ? <kbd className="font-num text-[10px] opacity-60">{kbd}</kbd> : null}
  </label>
));
SearchField.displayName = "SearchField";
