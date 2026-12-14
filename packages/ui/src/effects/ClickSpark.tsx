"use client";

import * as React from "react";
import { useFeel } from "./feel";

/**
 * Playful feedback: short accent-coloured sparks burst from the click point. Wraps any element.
 * Uses the Web Animations API on throwaway nodes (no React state per spark). Off unless the feel enables it.
 * `celebrate(el)` fires a bigger burst from an element's centre (e.g. after a successful save).
 */
function burst(host: HTMLElement, x: number, y: number, count: number, length: number) {
  for (let i = 0; i < count; i++) {
    const s = document.createElement("span");
    const angle = (i / count) * Math.PI * 2;
    s.setAttribute("aria-hidden", "true");
    Object.assign(s.style, {
      position: "absolute",
      left: `${x}px`,
      top: `${y}px`,
      width: "2px",
      height: `${length * 0.5}px`,
      borderRadius: "2px",
      background: "var(--lg-accent)",
      pointerEvents: "none",
      transformOrigin: "50% 0",
    });
    host.appendChild(s);
    const deg = (angle * 180) / Math.PI - 90;
    s.animate(
      [
        { transform: `rotate(${deg}deg) translateY(4px) scaleY(1)`, opacity: 1 },
        { transform: `rotate(${deg}deg) translateY(${length}px) scaleY(0.2)`, opacity: 0 },
      ],
      { duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    ).onfinish = () => s.remove();
  }
}

export function celebrate(el: HTMLElement | null) {
  if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const host = el.offsetParent instanceof HTMLElement ? el.offsetParent : document.body;
  const r = el.getBoundingClientRect();
  const h = host.getBoundingClientRect();
  burst(host, r.left - h.left + r.width / 2, r.top - h.top + r.height / 2, 14, 46);
}

export function ClickSpark({ children, className }: { children: React.ReactNode; className?: string }) {
  const f = useFeel();
  const ref = React.useRef<HTMLSpanElement>(null);
  if (!f.effects.sparks) return <>{children}</>;
  return (
    <span
      ref={ref}
      className={"relative inline-flex " + (className ?? "")}
      onPointerDown={(e) => {
        const host = ref.current;
        if (!host) return;
        const r = host.getBoundingClientRect();
        burst(host, e.clientX - r.left, e.clientY - r.top, 8, 26);
      }}
    >
      {children}
    </span>
  );
}
