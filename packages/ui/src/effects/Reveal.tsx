"use client";

import * as React from "react";
import { motion } from "motion/react";
import { useFeel, useFeelTransition } from "./feel";

/**
 * Fade/slide content in when it scrolls into view. Distance, timing and blur come from the active feel.
 *
 * GLASS GOTCHA: `filter` and `opacity < 1` on an ANCESTOR make every backdrop-filter inside it go flat
 * (the ancestor becomes the backdrop root). Reveal clears both when it finishes (filter: none), so glass
 * inside a Reveal looks right once settled. Never leave a static filter on a wrapper of glass.
 */
export function Reveal({
  children,
  delay = 0,
  className,
  as = "div",
}: {
  children: React.ReactNode;
  delay?: number;
  className?: string;
  as?: "div" | "section" | "li" | "article";
}) {
  const f = useFeel();
  const transition = useFeelTransition(delay);
  const Comp = motion[as];
  if (!f.effects.reveal) return React.createElement(as, { className }, children);
  return (
    <Comp
      className={className}
      initial={{ opacity: 0, y: f.distance, filter: f.blurIn ? `blur(${f.blurIn}px)` : "none" }}
      whileInView={{ opacity: 1, y: 0, filter: f.blurIn ? "blur(0px)" : "none", transitionEnd: { filter: "none" } }}
      // Start as soon as the element peeks in (a late trigger makes content "pop").
      viewport={{ once: true, amount: 0.05, margin: "0px 0px -6% 0px" }}
      // Opacity finishes a little before movement, so the element is solid while it settles (less "clunky").
      transition={{ ...transition, opacity: { duration: Math.max(0.1, f.duration * 0.7), ease: "easeOut", delay: delay * f.delayScale } }}
    >
      {children}
    </Comp>
  );
}

/** Reveal a list of children one after another (cards, rows, features). */
export function Stagger({ children, className, itemClassName = "h-full" }: { children: React.ReactNode; className?: string; itemClassName?: string }) {
  const f = useFeel();
  return (
    <div className={className}>
      {React.Children.map(children, (child, i) => (
        <Reveal key={i} delay={i * f.stagger} className={itemClassName}>
          {child}
        </Reveal>
      ))}
    </div>
  );
}
