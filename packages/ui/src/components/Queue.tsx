import * as React from "react";
import { cn } from "../lib/utils";
import { Button } from "./Button";
import { Chip } from "./Chip";
import { MiniBars } from "./DotHistogram";

/**
 * Generic list row (video list style): leading icon tile OR initials avatar, title + meta, optional
 * mini-bars, trailing slot (status chip, button, value). Use inside <ul className="divide-y divide-lg-hairline">.
 */
export function ListRow({
  icon,
  initials,
  title,
  meta,
  bars,
  trailing,
  className,
}: {
  icon?: React.ReactNode;
  /** Shows a round avatar instead of an icon tile (people lists). */
  initials?: string;
  title: string;
  meta?: string;
  bars?: number[];
  trailing?: React.ReactNode;
  className?: string;
}) {
  return (
    <li className={cn("flex items-center gap-3 py-2.5", className)}>
      {initials ? (
        <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-lg-tile text-[11px] font-medium text-lg-ink">
          {initials}
        </span>
      ) : icon ? (
        <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-lg-tile text-lg-ink [&_svg]:size-4 [&_svg]:stroke-[1.6]">
          {icon}
        </span>
      ) : null}
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate text-[13px] font-medium text-lg-ink">{title}</p>
        {meta ? <p className="truncate text-[11px] text-lg-muted">{meta}</p> : null}
      </div>
      {bars ? <MiniBars values={bars} summary={`${title} recent activity`} className="hidden h-3 w-24 sm:block" /> : null}
      {trailing ? <div className="shrink-0">{trailing}</div> : null}
    </li>
  );
}

/**
 * Video "Workflows" list row: icon tile, name + meta, gray mini-bars, status chip. (ListRow preset.)
 */
export function WorkflowRow({
  icon,
  name,
  meta,
  bars,
  status,
  statusTone = "accent",
  className,
}: {
  icon: React.ReactNode;
  name: string;
  meta: string;
  bars: number[];
  status: string;
  statusTone?: "accent" | "dark" | "neutral";
  className?: string;
}) {
  return (
    <ListRow
      icon={icon}
      title={name}
      meta={meta}
      bars={bars}
      trailing={<Chip tone={statusTone} size="sm">{status}</Chip>}
      className={className}
    />
  );
}

/**
 * Video "Needs you" queue card: meta line, title, description, primary (black) / secondary (glass + key hint).
 * Labels are configurable ("Assign" / "Skip", ...). selected = lime ring + soft glow. Decoration only.
 */
export function ApprovalCard({
  meta,
  title,
  description,
  selected,
  onApprove,
  onDecline,
  approveLabel = "Approve",
  declineLabel = "Decline",
  declineKbd = "Esc",
  className,
}: {
  meta: string;
  title: string;
  description?: string;
  selected?: boolean;
  onApprove?: () => void;
  onDecline?: () => void;
  approveLabel?: string;
  declineLabel?: string;
  /** Keyboard hint on the secondary pill; pass "" to hide. */
  declineKbd?: string;
  className?: string;
}) {
  return (
    <article
      className={cn(
        "lg-transition rounded-[13px] border border-lg-hairline bg-lg-queue p-3.5",
        selected ? "lg-selected-ring" : "shadow-[0_1px_2px_rgb(0_0_0/0.04)]",
        className,
      )}
    >
      <p className="font-num text-[10px] uppercase tracking-[0.04em] text-lg-muted">{meta}</p>
      <h4 className="mt-1.5 text-[13px] font-medium text-lg-ink">{title}</h4>
      {description ? <p className="mt-0.5 text-[11.5px] text-lg-muted">{description}</p> : null}
      <div className="mt-3 flex items-center gap-2">
        <Button variant="black" size="xs" onClick={onApprove}>{approveLabel}</Button>
        <Button variant="glass" size="xs" kbd={declineKbd || undefined} onClick={onDecline}>{declineLabel}</Button>
      </div>
    </article>
  );
}
