import * as React from "react";
import { cn } from "../lib/utils";

/**
 * Window shell, replicating both reference compositions.
 *
 *   railPlacement="inset"   (video):   studio > window[ traffic lights / [rail tray | sidebar pane | main pane] ]
 *   railPlacement="outside" (still 1): studio > [rail tray] gap [window[ sidebar pane (traffic lights inside) | main pane ]]
 *
 * Every layer is its own surface with its own rim: tray, window bezel (~10px), panes. That stacked
 * thickness is the look; do not flatten panes into the window.
 */
export function AppShell({
  rail,
  sidebar,
  children,
  railPlacement = "inset",
  windowTools,
  mobileNav,
  persistRail = false,
  className,
  windowClassName,
}: {
  rail?: React.ReactNode;
  sidebar?: React.ReactNode;
  children: React.ReactNode;
  railPlacement?: "inset" | "outside";
  /** Top-right of the sidebar pane in still 1 (sidebar toggle icon). */
  windowTools?: React.ReactNode;
  /** Sidebar shows from lg, rail from md. Below md both hide; pass a <Toolbar> here and it floats at the bottom (not in the reference). */
  mobileNav?: React.ReactNode;
  /** Keep the rail visible below the md breakpoint. */
  persistRail?: boolean;
  className?: string;
  windowClassName?: string;
}) {
  const mobile = mobileNav ? (
    <div className="fixed inset-x-0 bottom-3 z-40 flex justify-center px-3 md:hidden">{mobileNav}</div>
  ) : null;
  if (railPlacement === "outside") {
    return (
      <div className={cn("flex min-h-dvh items-start bg-[#f4f6f8]", className)}>
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-pill focus:bg-black focus:px-4 focus:py-2 focus:text-white">
          Skip to content
        </a>
        {rail ? <div className={cn("sticky top-0 shrink-0 self-start", persistRail ? "flex" : "hidden md:flex")}>{rail}</div> : null}
        {sidebar ? <aside className="hidden min-w-0 shrink-0 p-3 lg:block">{sidebar}</aside> : null}
        <main id="main" tabIndex={-1} className={cn("min-w-0 flex-1 px-4 py-6 text-left sm:px-6 md:px-8", mobileNav ? "pb-24" : "pb-10", windowClassName)}>
          {children}
        </main>
        {mobile}
      </div>
    );
  }

  return (
    <div className={cn("lg-studio p-2 md:p-8", className)}>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-pill focus:bg-black focus:px-4 focus:py-2 focus:text-white">
        Skip to content
      </a>
      <div className={cn("lg-window mx-auto flex max-w-[1440px] flex-col p-2.5", windowClassName)}>
        <div
          className={cn(
            "grid flex-1 gap-2.5",
            rail && sidebar && "md:grid-cols-[auto_minmax(0,1fr)] lg:grid-cols-[auto_15.5rem_minmax(0,1fr)]",
            rail && !sidebar && "md:grid-cols-[auto_minmax(0,1fr)]",
            !rail && sidebar && "lg:grid-cols-[15.5rem_minmax(0,1fr)]",
          )}
        >
          {rail ? <div className="hidden md:block">{rail}</div> : null}
          {sidebar ? <aside className="lg-pane hidden min-w-0 flex-col p-2.5 lg:flex">{sidebar}</aside> : null}
          <main id="main" tabIndex={-1} className="lg-main min-w-0 p-5 pb-24 md:pb-5">
            {children}
          </main>
        </div>
      </div>
      {mobile}
    </div>
  );
}

/**
 * Marketing product shot (the video / still 1 framing): the window floats on the studio sweep with a slight
 * 3D tilt and a soft contact shadow. Pass tilt={0} for a straight-on frame.
 */
export function ProductShot({
  children,
  tilt = 8,
  className,
}: {
  children: React.ReactNode;
  tilt?: number;
  className?: string;
}) {
  return (
    <div className={cn("lg-studio grid place-items-center overflow-hidden p-10 [perspective:2200px]", className)}>
      <div
        className="w-full max-w-[1280px] motion-safe:transition-transform motion-safe:duration-700"
        style={{ transform: `rotateX(${tilt * 0.6}deg) rotateY(${-tilt}deg) rotateZ(${tilt * 0.12}deg)`, transformStyle: "preserve-3d" }}
      >
        {children}
        <div aria-hidden="true" className="mx-auto mt-6 h-6 w-[80%] rounded-[50%] bg-black/25 blur-2xl" />
      </div>
    </div>
  );
}
