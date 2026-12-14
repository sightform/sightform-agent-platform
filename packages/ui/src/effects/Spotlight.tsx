"use client";

import * as React from "react";
import { cn } from "../lib/utils";
import { useFeel } from "./feel";

/**
 * Light that follows the cursor across a glass surface: a soft inner glow plus a brighter RIM segment
 * (the "liquid" edge catching light). Put it inside any .lg-glass / .lg-card / .lg-window element
 * (needs position: relative, which the material classes already set). Updates CSS variables directly,
 * so moving the pointer never re-renders React. Off unless the feel enables it (or force=true).
 */
export function Spotlight({ size = 260, force = false, className }: { size?: number; force?: boolean; className?: string }) {
  const f = useFeel();
  const ref = React.useRef<HTMLSpanElement>(null);
  const on = force ? f.name !== "still" : f.effects.spotlight;

  React.useEffect(() => {
    const el = ref.current;
    const host = el?.parentElement;
    if (!on || !el || !host) return;
    const move = (e: PointerEvent) => {
      const r = host.getBoundingClientRect();
      el.style.setProperty("--sx", `${e.clientX - r.left}px`);
      el.style.setProperty("--sy", `${e.clientY - r.top}px`);
      el.style.opacity = "1";
    };
    const leave = () => {
      el.style.opacity = "0";
    };
    host.addEventListener("pointermove", move);
    host.addEventListener("pointerleave", leave);
    return () => {
      host.removeEventListener("pointermove", move);
      host.removeEventListener("pointerleave", leave);
    };
  }, [on]);

  if (!on) return null;
  const glow = `radial-gradient(${size}px circle at var(--sx, 50%) var(--sy, 50%), var(--lg-spot, rgb(255 255 255 / 0.22)), transparent 65%)`;
  const rim = `radial-gradient(${size * 0.8}px circle at var(--sx, 50%) var(--sy, 50%), var(--lg-spot-rim, rgb(255 255 255 / 0.9)), transparent 60%)`;
  return (
    <span ref={ref} aria-hidden="true" className={cn("lg-transition pointer-events-none absolute inset-0 rounded-[inherit] opacity-0", className)}>
      <span className="absolute inset-0 rounded-[inherit]" style={{ background: glow }} />
      <span
        className="absolute inset-0 rounded-[inherit]"
        style={{
          padding: 1,
          background: rim,
          WebkitMask: "linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)",
          WebkitMaskComposite: "xor",
          maskComposite: "exclude",
        }}
      />
    </span>
  );
}
