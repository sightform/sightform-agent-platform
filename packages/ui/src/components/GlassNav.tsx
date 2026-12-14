import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cn } from "../lib/utils";

/**
 * Navigation chrome.
 *   <Rail>      dark rounded-rect capsule INSIDE a glass tray (both references). Not a pill.
 *   <RailItem>  icon slot; active = lighter rounded square with a top sheen (not a circle).
 *   <Toolbar>   horizontal lens-glass stadium (still 3) holding IconButtons + one raised pill.
 */
export function Rail({
  children,
  footer,
  logo,
  className,
  "aria-label": ariaLabel,
}: {
  children: React.ReactNode;
  /** Bottom slot (settings circle). Rendered as its own dark circle under the capsule (still 1, video). */
  footer?: React.ReactNode;
  /** Top mark (still 1: asterisk logo, separated by a hairline). */
  logo?: React.ReactNode;
  className?: string;
  "aria-label": string;
}) {
  return (
    <nav aria-label={ariaLabel} className={cn("flex h-dvh flex-col items-center px-2 py-3", className)}>
      <div className="lg-rail flex h-full w-[52px] flex-col items-center gap-2 px-1.5 py-2.5">
        {logo ? (
          <>
            <div className="grid size-9 place-items-center text-white [&_svg]:size-5">{logo}</div>
            <div aria-hidden="true" className="h-px w-6 bg-white/15" />
          </>
        ) : null}
        {children}
        <div className="min-h-2 flex-1" />
        {footer}
      </div>
    </nav>
  );
}

export const RailItem = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon: React.ReactNode; active?: boolean; asChild?: boolean }
>(({ label, icon, active, asChild, className, type, children, ...props }, ref) => {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      ref={ref}
      {...(!asChild ? { type: type ?? "button" } : {})}
      aria-label={label}
      title={label}
      aria-current={active ? "page" : undefined}
      className={cn(
        "lg-transition grid size-10 place-items-center rounded-[11px] focus-visible:outline-white",
        "[&_svg]:size-[18px] [&_svg]:stroke-[1.6]",
        active ? "lg-rail-slot-active" : "hover:bg-white/8",
        className,
      )}
      {...props}
    >
      {asChild ? children : <span aria-hidden="true" className="inline-flex">{icon}</span>}
    </Comp>
  );
});
RailItem.displayName = "RailItem";

export function Toolbar({
  children,
  className,
  "aria-label": ariaLabel,
}: {
  children: React.ReactNode;
  className?: string;
  "aria-label": string;
}) {
  return (
    <nav aria-label={ariaLabel} className={cn("lg-glass lg-thick flex items-center gap-4 rounded-pill p-3", className)}>
      {children}
    </nav>
  );
}

/** Back-compat aliases for v1 imports. */
export const GlassNav = Toolbar;
