import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../lib/utils";

/**
 * Generic surface. Tones map 1:1 to the material classes in tokens.css:
 *   glass (lens), raised, recessed, tint, window, pane, main, card.
 * Add `thick` for the inner double contour (stills 2/3 controls and cards).
 */
export const glassPanelVariants = cva("", {
  variants: {
    tone: {
      glass: "lg-glass",
      raised: "lg-raised",
      recessed: "lg-recessed",
      tint: "lg-tint",
      window: "lg-window",
      pane: "lg-pane",
      main: "lg-main",
      card: "lg-card",
    },
    radius: {
      window: "rounded-window",
      pane: "rounded-pane",
      card: "rounded-card",
      row: "rounded-row",
      pill: "rounded-pill",
    },
    thick: { true: "lg-thick", false: "" },
  },
  defaultVariants: { tone: "glass", radius: "card", thick: false },
});

export interface GlassPanelProps extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof glassPanelVariants> {
  asChild?: boolean;
}

export const GlassPanel = React.forwardRef<HTMLDivElement, GlassPanelProps>(
  ({ className, tone, radius, thick, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "div";
    return <Comp ref={ref} className={cn(glassPanelVariants({ tone, radius, thick }), className)} {...props} />;
  },
);
GlassPanel.displayName = "GlassPanel";

/** Content card (video: white plate; stills: glass card with bright top/left rim). */
export const Card = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => <div ref={ref} className={cn("lg-card", className)} {...props} />,
);
Card.displayName = "Card";
