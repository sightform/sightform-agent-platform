"use client";

import * as React from "react";
import { useReducedMotion } from "motion/react";

/**
 * Look & feel presets (EXTENSION: the x6sense reference only shows "calm").
 * A customer describes how the product should feel in plain words; pick the preset whose `words` match best.
 * One preset per page. Combine at most one accent effect from another preset (e.g. calm + magnetic CTA).
 */
export type FeelName = "calm" | "crisp" | "tactile" | "cinematic" | "playful";

export type Feel = {
  name: FeelName | "still";
  label: string;
  /** Plain-language words customers use; the intake step matches against these. */
  words: string[];
  /** One sentence a non-designer understands. */
  promise: string;
  duration: number; // seconds, UI transitions and reveals
  ease: [number, number, number, number];
  /** Spring for physical effects (magnetic, tilt, press). */
  spring: { stiffness: number; damping: number; mass?: number };
  distance: number; // px a reveal travels
  stagger: number; // s between items
  blurIn: number; // px of content blur at reveal start (cinematic only)
  press: number; // scale on press
  /** Multiplies every `delay` passed to Reveal/TextReveal, so page choreography speeds up or slows down with the feel. */
  delayScale: number;
  /** How long a KPI counts up (ms). 0 = show the number immediately. Pass to <CountUp durationMs>. */
  countMs: number;
  effects: {
    reveal: boolean;
    textReveal: "none" | "fade" | "words";
    spotlight: boolean;
    magnetic: number; // 0 = off, else pull strength 0..0.25
    magneticMax: number; // px cap on the lean
    tilt: number; // max degrees, 0 = off
    smoothScroll: boolean;
    sparks: boolean;
  };
  /** Where this preset is allowed. Heavy presets stay on marketing pages. */
  surfaces: ("app" | "marketing")[];
};

export const FEELS: Record<FeelName, Feel> = {
  calm: {
    name: "calm",
    label: "Calm",
    words: ["calm", "clean", "professional", "trustworthy", "minimal", "quiet", "focused", "serene", "elegant", "apple-like", "simple", "reassuring"],
    promise: "Slow and soft: things drift gently into place and numbers count up unhurried.",
    duration: 0.9,
    ease: [0.25, 1, 0.5, 1],
    spring: { stiffness: 220, damping: 30 },
    distance: 18,
    stagger: 0.12,
    blurIn: 0,
    press: 0.98,
    countMs: 1800,
    delayScale: 1.3,
    effects: { reveal: true, textReveal: "fade", spotlight: false, magnetic: 0, magneticMax: 0, tilt: 0, smoothScroll: false, sparks: false },
    surfaces: ["app", "marketing"],
  },
  crisp: {
    name: "crisp",
    label: "Crisp",
    words: ["fast", "snappy", "efficient", "sharp", "technical", "no-nonsense", "productive", "precise", "responsive", "power user", "like linear", "developer"],
    promise: "No waiting: content is simply there, numbers show at once, every click answers instantly.",
    duration: 0.12,
    ease: [0.2, 0, 0, 1],
    spring: { stiffness: 600, damping: 40 },
    distance: 0,
    stagger: 0.015,
    blurIn: 0,
    press: 0.97,
    countMs: 0,
    delayScale: 0.1,
    effects: { reveal: true, textReveal: "none", spotlight: false, magnetic: 0, magneticMax: 0, tilt: 0, smoothScroll: false, sparks: false },
    surfaces: ["app", "marketing"],
  },
  tactile: {
    name: "tactile",
    label: "Tactile",
    words: ["satisfying", "physical", "touchable", "tactile", "hardware", "solid", "crafted", "premium feel", "delightful", "juicy", "real", "springy"],
    promise: "Controls feel like objects: they lean toward you, tilt and spring back.",
    duration: 0.28,
    ease: [0.22, 1, 0.36, 1],
    spring: { stiffness: 380, damping: 24 },
    distance: 10,
    stagger: 0.05,
    blurIn: 0,
    press: 0.96,
    countMs: 1000,
    delayScale: 0.8,
    effects: { reveal: true, textReveal: "fade", spotlight: false, magnetic: 0.12, magneticMax: 6, tilt: 6, smoothScroll: false, sparks: false },
    surfaces: ["app", "marketing"],
  },
  cinematic: {
    name: "cinematic",
    label: "Cinematic",
    words: ["premium", "luxurious", "dramatic", "immersive", "wow", "launch", "story", "cinematic", "high-end", "editorial", "impressive", "flagship"],
    promise: "The page unfolds like a film: smooth scrolling, words arriving, light following the cursor.",
    duration: 0.7,
    ease: [0.16, 1, 0.3, 1],
    spring: { stiffness: 140, damping: 22 },
    distance: 24,
    stagger: 0.09,
    blurIn: 6,
    press: 0.98,
    countMs: 2200,
    delayScale: 1.4,
    effects: { reveal: true, textReveal: "words", spotlight: true, magnetic: 0.08, magneticMax: 4, tilt: 3, smoothScroll: true, sparks: false },
    surfaces: ["marketing"],
  },
  playful: {
    name: "playful",
    label: "Playful",
    words: ["fun", "friendly", "joyful", "playful", "energetic", "bold", "quirky", "youthful", "cheerful", "bouncy", "lively", "whimsical"],
    promise: "Bouncy and generous: clicks spark, successes celebrate.",
    duration: 0.45,
    ease: [0.34, 1.56, 0.64, 1],
    spring: { stiffness: 260, damping: 12 },
    distance: 16,
    stagger: 0.07,
    blurIn: 0,
    press: 0.94,
    countMs: 1200,
    delayScale: 1,
    effects: { reveal: true, textReveal: "words", spotlight: false, magnetic: 0.18, magneticMax: 10, tilt: 8, smoothScroll: false, sparks: true },
    surfaces: ["marketing"],
  },
};

/** What everything collapses to when the visitor asks for reduced motion. */
export const STILL: Feel = {
  ...FEELS.calm,
  name: "still",
  label: "Still",
  duration: 0,
  distance: 0,
  stagger: 0,
  blurIn: 0,
  press: 1,
  countMs: 0,
  delayScale: 0,
  effects: { reveal: false, textReveal: "none", spotlight: false, magnetic: 0, magneticMax: 0, tilt: 0, smoothScroll: false, sparks: false },
};

/** Best preset for a free-text description. Ties and no match fall back to calm (the reference's own feel). */
export function feelFromWords(description: string): FeelName {
  const text = description.toLowerCase();
  let best: FeelName = "calm";
  let score = 0;
  for (const f of Object.values(FEELS)) {
    const s = f.words.reduce((n, w) => n + (text.includes(w) ? 1 : 0), 0);
    if (s > score) {
      best = f.name as FeelName;
      score = s;
    }
  }
  return best;
}

const FeelContext = React.createContext<Feel>(FEELS.calm);

/**
 * Wrap a page (or section) to apply a preset. Sets data-feel for the CSS tokens (--lg-dur, --lg-ease, --lg-press)
 * and provides the JS config to effect components. Honors prefers-reduced-motion automatically.
 */
export function FeelProvider({ feel = "calm", children }: { feel?: FeelName; children: React.ReactNode }) {
  const reduce = useReducedMotion();
  const value = reduce ? STILL : FEELS[feel];
  return (
    <FeelContext.Provider value={value}>
      <div data-feel={value.name} style={{ display: "contents" }}>
        {children}
      </div>
    </FeelContext.Provider>
  );
}

export const useFeel = () => React.useContext(FeelContext);

/** Motion transition for the active feel (tween for calm/crisp/cinematic, spring for tactile/playful). */
export function useFeelTransition(rawDelay = 0) {
  const f = useFeel();
  const delay = rawDelay * f.delayScale;
  if (f.name === "still") return { duration: 0, delay: 0 };
  if (f.name === "tactile" || f.name === "playful") return { type: "spring" as const, ...f.spring, delay };
  return { duration: f.duration, ease: f.ease, delay };
}
