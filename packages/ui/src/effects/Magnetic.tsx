"use client";

import * as React from "react";
import { motion, useMotionValue, useSpring } from "motion/react";
import { useFeel } from "./feel";

/**
 * The wrapped control leans a few pixels toward the cursor and springs back (tactile / cinematic / playful CTAs).
 * Use on ONE primary action per view.
 *
 * Distance is measured from the control's RESTING position (the static outer span), never from where it has
 * moved to; measuring the moving element makes it chase the cursor. The lean is capped at `max` px and fades
 * out with distance, so it reads as a nudge, not a drag.
 */
export function Magnetic({
  children,
  strength,
  max,
  range = 60,
}: {
  children: React.ReactNode;
  strength?: number;
  max?: number;
  range?: number;
}) {
  const f = useFeel();
  const pull = strength ?? f.effects.magnetic;
  const cap = max ?? f.effects.magneticMax;
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const spring = { stiffness: 170, damping: 18, mass: 0.6 };
  const sx = useSpring(x, spring);
  const sy = useSpring(y, spring);
  const anchor = React.useRef<HTMLSpanElement>(null);

  React.useEffect(() => {
    if (!pull) return;
    const clamp = (v: number) => Math.max(-cap, Math.min(cap, v));
    const move = (e: PointerEvent) => {
      const el = anchor.current;
      if (!el) return;
      const r = el.getBoundingClientRect(); // static wrapper: resting position
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      const outside = Math.max(0, Math.abs(dx) - r.width / 2, Math.abs(dy) - r.height / 2);
      if (outside > range) {
        x.set(0);
        y.set(0);
        return;
      }
      const falloff = 1 - outside / range; // full lean over the button, fading to 0 at the edge of range
      x.set(clamp(dx * pull * falloff));
      y.set(clamp(dy * pull * falloff));
    };
    const reset = () => {
      x.set(0);
      y.set(0);
    };
    window.addEventListener("pointermove", move);
    document.addEventListener("pointerleave", reset);
    return () => {
      window.removeEventListener("pointermove", move);
      document.removeEventListener("pointerleave", reset);
    };
  }, [pull, cap, range, x, y]);

  if (!pull) return <>{children}</>;
  return (
    <span ref={anchor} className="inline-flex">
      <motion.span className="inline-flex" style={{ x: sx, y: sy }}>
        {children}
      </motion.span>
    </span>
  );
}
