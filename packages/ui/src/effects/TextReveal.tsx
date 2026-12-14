"use client";

import * as React from "react";
import { motion } from "motion/react";
import { useFeel } from "./feel";

/**
 * Headline reveal. calm = whole line fades; cinematic/playful = word by word; crisp/still = no motion.
 * Screen readers get the full sentence once (aria-label); the animated words are aria-hidden.
 */
export function TextReveal({
  text,
  as = "h1",
  className,
  delay: rawDelay = 0,
}: {
  text: string;
  as?: "h1" | "h2" | "h3" | "p";
  className?: string;
  delay?: number;
}) {
  const f = useFeel();
  const delay = rawDelay * f.delayScale;
  const Tag = as;
  const mode = f.effects.textReveal;

  if (mode === "none") return <Tag className={className}>{text}</Tag>;

  if (mode === "fade") {
    const M = motion[as];
    return (
      <M
        className={className}
        initial={{ opacity: 0, y: f.distance / 2 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: f.duration * 1.4, ease: f.ease, delay }}
      >
        {text}
      </M>
    );
  }

  const words = text.split(" ");
  const springy = f.name === "playful";
  return (
    <Tag className={className} aria-label={text}>
      {words.map((w, i) => (
        <motion.span
          key={i}
          aria-hidden="true"
          className="inline-block whitespace-pre"
          initial={{ opacity: 0, y: f.distance, filter: f.blurIn ? `blur(${f.blurIn}px)` : "none" }}
          animate={{ opacity: 1, y: 0, filter: "none" }}
          transition={
            springy
              ? { type: "spring", ...f.spring, delay: delay + i * f.stagger }
              : { duration: f.duration, ease: f.ease, delay: delay + i * f.stagger }
          }
        >
          {w + (i < words.length - 1 ? " " : "")}
        </motion.span>
      ))}
    </Tag>
  );
}
