import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../lib/utils";

/**
 * Pill button. Pick the variant that the reference uses for that exact role:
 *   black   - video primary ("+ New workflow", "Approve", "Pause retries")         [fieldnote]
 *   raised  - still 3 primary ("Connect Now"), still 2 secondary ("Cancel")         [frost/mono]
 *   tint    - still 2 primary ("Continue"): blue lens glass                         [frost]
 *   glass   - clear lens pill (toolbar items, quiet secondaries "Decline", "Trace")
 *   dashed  - still 1 "See Report ->" dotted outline                               [mono]
 *   ghost   - text-only (unselected range options)
 *   onDark  - on the dark rail
 */
export const buttonVariants = cva(
  [
    "lg-transition relative inline-flex select-none items-center justify-center gap-2 whitespace-nowrap",
    "disabled:pointer-events-none disabled:opacity-50 motion-safe:active:scale-[var(--lg-press)]",
  ],
  {
    variants: {
      variant: {
        black: "lg-black rounded-pill font-medium",
        raised: "lg-raised rounded-pill font-medium text-lg-primary-ink",
        tint: "lg-tint lg-thick rounded-pill font-medium",
        glass: "lg-glass lg-thick rounded-pill font-medium text-lg-ink",
        dashed: "lg-dashed rounded-row font-normal text-lg-ink",
        ghost: "rounded-pill font-medium text-lg-ink hover:bg-lg-hover",
        onDark: "rounded-pill text-white hover:bg-white/10 focus-visible:outline-white",
      },
      size: {
        xs: "h-7 px-3 text-xs",
        sm: "h-8 px-3.5 text-[13px]",
        md: "h-10 px-5 text-sm",
        lg: "h-12 px-7 text-[17px]",
        xl: "h-14 px-9 text-[19px]",
        icon: "size-10 rounded-pill",
      },
    },
    defaultVariants: { variant: "black", size: "md" },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /** Keyboard hint shown inside the pill, e.g. "Esc" on Decline (video). */
  kbd?: string;
  /** Leading icon (decorative). */
  icon?: React.ReactNode;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, type, kbd, icon, children, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        ref={ref}
        {...(!asChild ? { type: type ?? "button" } : {})}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      >
        {asChild ? (
          children
        ) : (
          <>
            {icon ? <span aria-hidden="true" className="inline-flex [&>svg]:size-[1.1em]">{icon}</span> : null}
            {children}
            {kbd ? (
              <kbd className="ml-1 rounded-[5px] border border-current/20 px-1 py-px font-num text-[10px] font-normal opacity-60">
                {kbd}
              </kbd>
            ) : null}
          </>
        )}
      </Comp>
    );
  },
);
Button.displayName = "Button";

/** Circular lens icon button (still 3 toolbar: calendar / chart / document). */
export const IconButton = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon: React.ReactNode; size?: "sm" | "md" | "lg"; thick?: boolean }
>(({ label, icon, size = "md", thick = false, className, type, ...props }, ref) => (
  <button
    ref={ref}
    type={type ?? "button"}
    aria-label={label}
    title={label}
    className={cn(
      "lg-glass lg-transition inline-grid shrink-0 place-items-center rounded-pill text-lg-ink hover:brightness-105",
      thick && "lg-thick",
      size === "sm" && "size-9 [&_svg]:size-4",
      size === "md" && "size-11 [&_svg]:size-5",
      size === "lg" && "size-14 [&_svg]:size-6",
      className,
    )}
    {...props}
  >
    <span aria-hidden="true" className="inline-flex [&_svg]:stroke-[1.5]">{icon}</span>
  </button>
));
IconButton.displayName = "IconButton";
