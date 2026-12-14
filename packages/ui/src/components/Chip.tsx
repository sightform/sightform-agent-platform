import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../lib/utils";

/**
 * Status / delta chip.
 *   accent   - solid lime (video: "Healthy", "Waiting on you", "+ 26.4%", "3" badge)
 *   positive - variant-aware delta (mono: mint text on translucent chip "↑ 204%"; frost: mint fill)
 *   neutral  - quiet gray
 *   dark     - near-black ("Slow 3.1×")
 *   legend   - dot + label (chart legend row)
 */
export const chipVariants = cva(
  "inline-flex items-center gap-1.5 rounded-pill font-medium leading-none tabular-nums",
  {
    variants: {
      tone: {
        accent: "bg-lg-accent text-lg-accent-ink",
        positive: "bg-lg-positive text-lg-positive-ink",
        neutral: "bg-lg-tile text-lg-body",
        dark: "bg-lg-chip-dark text-lg-chip-dark-ink",
        legend: "bg-transparent text-lg-muted",
      },
      size: {
        sm: "h-5 px-2 text-[10.5px]",
        md: "h-6 px-2.5 text-[11.5px]",
        lg: "h-8 px-3 text-[13px]",
      },
    },
    defaultVariants: { tone: "neutral", size: "md" },
  },
);

export interface ChipProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof chipVariants> {
  /** Small coloured dot before the label (legend / live status). */
  dot?: string;
}

export function Chip({ className, tone, size, dot, children, ...props }: ChipProps) {
  return (
    <span className={cn(chipVariants({ tone, size }), className)} {...props}>
      {dot ? <span aria-hidden="true" className="size-1.5 rounded-full" style={{ background: dot }} /> : null}
      {children}
    </span>
  );
}
