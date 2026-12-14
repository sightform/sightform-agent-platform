"use client";

import * as React from "react";
import { Toggle } from "./Controls";

/**
 * Optional "Reduce transparency" switch (fallback only; does not change the default replica rendering).
 * Sets <html data-transparency="reduced">, which turns frost off. Persists in localStorage.
 */
export function TransparencyToggle({ className }: { className?: string }) {
  const [reduced, setReduced] = React.useState(false);

  React.useEffect(() => {
    setReduced(document.documentElement.dataset.transparency === "reduced");
  }, []);

  const set = (next: boolean) => {
    setReduced(next);
    if (next) document.documentElement.dataset.transparency = "reduced";
    else delete document.documentElement.dataset.transparency;
    try {
      localStorage.setItem("lg-transparency", next ? "reduced" : "full");
    } catch {
      /* storage unavailable */
    }
  };

  return <Toggle label="Reduce transparency" showLabel checked={reduced} onCheckedChange={set} className={className} />;
}
