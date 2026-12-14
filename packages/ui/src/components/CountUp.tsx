"use client";

import * as React from "react";

/**
 * Count-up for a hero metric (observed micro-interaction: 193 -> 322 -> 340 in the video).
 * Respects prefers-reduced-motion (renders the final value at once). The real value is always in the
 * DOM as visually hidden text for screen readers; the animating frames are aria-hidden.
 */
export function CountUp({
  value,
  durationMs = 900,
  format = (n: number) => Math.round(n).toLocaleString(),
}: {
  value: number;
  durationMs?: number;
  format?: (n: number) => string;
}) {
  const [shown, setShown] = React.useState(value); // server/no-JS render shows the real number

  // Layout effect: reset to 0 BEFORE the first paint, so the final value never flashes before counting.
  const useIsoLayoutEffect = typeof window === "undefined" ? React.useEffect : React.useLayoutEffect;
  useIsoLayoutEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || durationMs <= 0) {
      setShown(value);
      return;
    }
    setShown(0);
  }, [value, durationMs]);

  React.useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || durationMs <= 0) {
      setShown(value);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const from = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(from + (value - from) * eased);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, durationMs]);

  return (
    <span className="tabular-nums">
      <span className="sr-only">{format(value)}</span>
      <span aria-hidden="true">{format(shown)}</span>
    </span>
  );
}
