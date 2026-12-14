"use client";

/*
 * Adapted from ObsidianUI "smooth-scroll" (https://www.obsidianui.dev/docs/smooth-scroll)
 * Copyright (c) 2026 ObsidianUI. MIT License (see ./THIRD_PARTY.md).
 * Changes: runs only when the active feel enables smooth scrolling (cinematic); otherwise renders children as-is.
 */
import { type ReactNode, useEffect } from "react";
import type Lenis from "lenis";
import { useFeel } from "./feel";

export function SmoothScroll({ children }: { children: ReactNode }) {
  const enabled = useFeel().effects.smoothScroll;

  useEffect(() => {
    if (!enabled) return;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    let disposed = false;
    let generation = 0;
    let instance: Lenis | null = null;
    let frame: number | null = null;

    const stop = () => {
      generation++;
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      instance?.destroy();
      instance = null;
    };

    const update = async () => {
      stop();
      if (disposed || preference.matches) return;
      const currentGeneration = generation;
      try {
        const LenisClass = (await import("lenis")).default;
        if (disposed || preference.matches || currentGeneration !== generation) return;
        instance = new LenisClass({
          duration: 1.5,
          easing: (t: number) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
          orientation: "vertical",
          gestureOrientation: "vertical",
          smoothWheel: true,
          wheelMultiplier: 1,
          touchMultiplier: 2,
          infinite: false,
        });
        const raf = (time: number) => {
          if (disposed || !instance || currentGeneration !== generation) return;
          instance.raf(time);
          frame = requestAnimationFrame(raf);
        };
        frame = requestAnimationFrame(raf);
      } catch (e) {
        console.warn("Lenis not available:", e);
      }
    };

    void update();
    preference.addEventListener("change", update);
    return () => {
      disposed = true;
      preference.removeEventListener("change", update);
      stop();
    };
  }, [enabled]);

  return <>{children}</>;
}
