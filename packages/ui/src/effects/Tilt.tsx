"use client";

import * as React from "react";
import { motion, useMotionTemplate, useMotionValue, useSpring, useTransform } from "motion/react";
import { cn } from "../lib/utils";
import { useFeel } from "./feel";

/**
 * Card that tilts toward the cursor in 3D with a moving specular glare (glass catching light).
 * Wrap a .lg-card / .lg-glass element. Max angle comes from the feel (0 = off).
 */
export function Tilt({ children, max, glare = true, className }: { children: React.ReactNode; max?: number; glare?: boolean; className?: string }) {
  const f = useFeel();
  const deg = max ?? f.effects.tilt;
  const px = useMotionValue(0.5);
  const py = useMotionValue(0.5);
  const rx = useSpring(useTransform(py, [0, 1], [deg, -deg]), f.spring);
  const ry = useSpring(useTransform(px, [0, 1], [-deg, deg]), f.spring);
  const gx = useTransform(px, (v) => `${v * 100}%`);
  const gy = useTransform(py, (v) => `${v * 100}%`);
  const glareBg = useMotionTemplate`radial-gradient(320px circle at ${gx} ${gy}, rgb(255 255 255 / 0.28), transparent 60%)`;

  if (!deg) return <div className={className}>{children}</div>;
  return (
    <div className={cn("[perspective:1000px]", className)}>
      <motion.div
        className="relative h-full [transform-style:preserve-3d]"
        style={{ rotateX: rx, rotateY: ry }}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          px.set((e.clientX - r.left) / r.width);
          py.set((e.clientY - r.top) / r.height);
        }}
        onPointerLeave={() => {
          px.set(0.5);
          py.set(0.5);
        }}
      >
        {children}
        {glare ? (
          <motion.span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-card mix-blend-soft-light" style={{ background: glareBg }} />
        ) : null}
      </motion.div>
    </div>
  );
}
