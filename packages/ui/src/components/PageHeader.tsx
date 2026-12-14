import * as React from "react";
import { cn } from "../lib/utils";

/**
 * Page header used by both dashboards. Title size/weight come from the variant (.lg-title):
 * fieldnote 30px/500, mono 40px/400, frost 32px/600.
 *   eyebrow  - tiny uppercase breadcrumb (video)
 *   subtitle - dateline (video) or muted sentence (still 1)
 *   actions  - right side: range control, icon button, ONE primary
 */
export function PageHeader({
  title,
  subtitle,
  eyebrow,
  actions,
  className,
}: {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("flex flex-wrap items-end justify-between gap-3", className)}>
      <div>
        {eyebrow ? <p className="mb-1 font-num text-[10px] uppercase tracking-[0.08em] text-lg-muted">{eyebrow}</p> : null}
        <h1 className="lg-title">{title}</h1>
        {subtitle ? <p className="lg-subtitle mt-1">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
