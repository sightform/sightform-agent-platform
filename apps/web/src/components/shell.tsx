"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bot, Inbox, ListTree, Plug, Settings } from "lucide-react";
import { AppShell, Button, FeelProvider, Rail, RailItem } from "@sightform/ui";
import type { Session } from "@/domain/types";

/**
 * Tactile feel is press and spring timing only.
 * Magnetic, Tilt, and Spotlight are not mounted: controls do not follow the pointer.
 */
export function Shell({
  user,
  orgName,
  children,
}: {
  user: Session | null;
  orgName: string;
  children: React.ReactNode;
}) {
  const path = usePathname();
  const active = (href: string) => path === href || path.startsWith(`${href}/`);

  const rail = (
    <Rail
      aria-label="Sightform Agent Platform"
      logo={<span className="font-num text-[13px] tracking-tight" title="Sightform Agent Platform">Sf</span>}
      footer={
        <>
          {user ? <AccountMenu user={user} orgName={orgName} /> : null}
          <RailItem asChild active={active("/settings")} label="Settings" icon={<Settings />}>
            <Link href="/settings">
              <Settings aria-hidden="true" />
            </Link>
          </RailItem>
        </>
      }
    >
      <RailItem asChild active={active("/agents")} label="Agents" icon={<Bot />}>
        <Link href="/agents">
          <Bot aria-hidden="true" />
        </Link>
      </RailItem>
      <RailItem asChild active={active("/runs")} label="Runs" icon={<ListTree />}>
        <Link href="/runs">
          <ListTree aria-hidden="true" />
        </Link>
      </RailItem>
      <RailItem asChild active={active("/approvals")} label="Approvals" icon={<Inbox />}>
        <Link href="/approvals">
          <Inbox aria-hidden="true" />
        </Link>
      </RailItem>
      <RailItem asChild active={active("/connectors")} label="Connectors" icon={<Plug />}>
        <Link href="/connectors">
          <Plug aria-hidden="true" />
        </Link>
      </RailItem>
    </Rail>
  );

  return (
    <FeelProvider feel="tactile">
      <AppShell railPlacement="outside" persistRail rail={rail}>
        {children}
      </AppShell>
    </FeelProvider>
  );
}

function AccountMenu({ user, orgName }: { user: Session; orgName: string }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const initials = user.email.slice(0, 2).toUpperCase();

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPointer);
    };
  }, [open]);

  return (
    <div
      ref={rootRef}
      className="relative"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onBlur={(event) => {
        if (!rootRef.current?.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <RailItem
        ref={buttonRef}
        label={`Account, ${user.email}, ${user.role}`}
        title={`${orgName} · ${user.email}`}
        icon={<span className="font-num text-[11px] text-white">{initials}</span>}
        aria-expanded={open}
        aria-controls={panelId}
        aria-haspopup="menu"
        onClick={() => setOpen(true)}
        onFocus={() => setOpen(true)}
      />
      {open ? (
        <div className="absolute left-full top-0 z-50 pl-3">
          <div id={panelId} role="menu" aria-label="Account" className="sf-plate w-56 p-3 text-left text-lg-ink">
            <p className="text-[13px] font-medium">{orgName}</p>
            <p className="mt-1 truncate text-[12px] text-lg-muted">{user.email}</p>
            <p className="text-[12px] capitalize text-lg-muted">{user.role}</p>
            <form action="/api/auth/logout" method="post" className="mt-3">
              <Button type="submit" variant="ghost" size="sm" role="menuitem">
                Sign out
              </Button>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
