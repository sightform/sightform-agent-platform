import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cn } from "../lib/utils";

/** Section label + rows (still 1: "Projects", "Status", "History"; video: "Live", "Folders"). */
export function SidebarSection({
  label,
  action,
  children,
  className,
}: {
  label: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  const id = React.useId();
  return (
    <section aria-labelledby={id} className={cn("flex flex-col gap-0.5", className)}>
      <div className="flex items-center justify-between px-2 pb-1 pt-3">
        <h2 id={id} className="text-[12px] font-normal text-lg-muted">{label}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * Sidebar / tree row. Rounded RECT (radius ~10-12px), not a pill.
 * active = raised glass lens with a drop shadow underneath (still 1 "Dashboard" / "Fundimentals" rows).
 * depth  = indentation for the document tree (with a hairline guide like still 1).
 */
export const SidebarRow = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    icon?: React.ReactNode;
    count?: number | string;
    /** Lime dot / status colour in front of the label (video "Live" rows). */
    dot?: string;
    active?: boolean;
    depth?: 0 | 1 | 2 | 3;
    asChild?: boolean;
  }
>(({ icon, count, dot, active, depth = 0, asChild, className, children, type, ...props }, ref) => {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      ref={ref}
      {...(!asChild ? { type: type ?? "button" } : {})}
      aria-current={active ? "page" : undefined}
      className={cn(
        "lg-transition relative flex h-10 w-full items-center gap-2.5 rounded-row pr-2 text-left text-[14px] text-lg-body",
        "[&_svg]:size-[17px] [&_svg]:shrink-0 [&_svg]:stroke-[1.6]",
        active ? "lg-raised" : "border border-transparent hover:bg-lg-hover",
        className,
      )}
      style={{ paddingLeft: 10 + depth * 18 }}
      {...props}
    >
      {asChild ? (
        children
      ) : (
        <>
          {depth > 0 ? (
            <span aria-hidden="true" className="absolute inset-y-0 w-px bg-lg-hairline" style={{ left: depth * 18 - 2 }} />
          ) : null}
          {dot ? <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full" style={{ background: dot }} /> : null}
          {icon ? <span aria-hidden="true" className="inline-flex">{icon}</span> : null}
          <span className="min-w-0 flex-1 truncate">{children}</span>
          {count !== undefined ? <span className="lg-count">{count}</span> : null}
        </>
      )}
    </Comp>
  );
});
SidebarRow.displayName = "SidebarRow";

/** Avatar with a dark bezel ring + name/email (still 1) or workspace mark + name (video). */
export function Identity({
  name,
  meta,
  initials,
  square,
  className,
}: {
  name: string;
  meta?: string;
  initials: string;
  /** Video uses a black rounded-square workspace mark instead of a round avatar. */
  square?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-3 px-1", className)}>
      <span
        aria-hidden="true"
        className={cn(
          "grid shrink-0 place-items-center bg-lg-mark font-medium text-lg-mark-ink",
          square ? "size-8 rounded-[9px] text-[12px]" : "size-11 rounded-full text-[14px] ring-[3px] ring-lg-mark/70 ring-offset-2 ring-offset-lg-tile",
        )}
      >
        {initials}
      </span>
      <div className="min-w-0 leading-tight">
        <p className="truncate text-[14px] font-medium text-lg-ink">{name}</p>
        {meta ? <p className="truncate text-[12px] text-lg-muted">{meta}</p> : null}
      </div>
    </div>
  );
}
