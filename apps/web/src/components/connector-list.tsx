"use client";

import { useEffect, useState } from "react";
import { Globe, Mail, Plug, StickyNote } from "lucide-react";
import { Button } from "@sightform/ui";
import { formatWhen } from "@/domain/cost";
import type { ConnectorTool } from "@/domain/types";
import { hintLabel } from "@/gateway/policy";
import { disconnectConnectorAction, setToolAllowedAction, setToolEffectAction, syncConnectorAction } from "@/server/actions";

export interface ConnectorRow {
  id: string;
  name: string;
  url: string;
  kind?: "mcp" | "gmail" | "web";
  authType?: "none" | "bearer" | "oauth";
  authSecretKey?: string;
  secretSet: boolean;
  accountEmail?: string;
  status: "ok" | "needs_signin" | "error";
  statusMessage?: string;
  lastSyncAt?: string;
  tools: ConnectorTool[];
}

interface Memory {
  open: string[];
  closed: string[];
}

const MEMORY_KEY = "sf-connector-panels";

export function ConnectorList({ rows, writable, owner, addedId }: { rows: ConnectorRow[]; writable: boolean; owner: boolean; addedId?: string }) {
  const [memory, setMemory] = useState<Memory>({ open: [], closed: [] });
  const [descriptions, setDescriptions] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const stored = readMemory();
    if (stored) setMemory(stored);
  }, []);

  function toggle(row: ConnectorRow) {
    const openNow = isOpen(row, addedId, memory);
    const next: Memory = {
      open: memory.open.filter((id) => id !== row.id),
      closed: memory.closed.filter((id) => id !== row.id),
    };
    if (openNow) next.closed.push(row.id);
    else next.open.push(row.id);
    setMemory(next);
    writeMemory(next);
  }

  return (
    <ul className="mt-6 grid gap-3">
      {rows.map((row) => {
        const open = isOpen(row, addedId, memory);
        const panelId = `connector-panel-${row.id}`;
        return (
          <li key={row.id} className="sf-plate">
            <div className="flex items-center gap-3 px-3 py-2.5">
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-3 rounded-[var(--lg-radius-row)] px-2 py-1.5 text-left hover:bg-lg-hover motion-safe:active:scale-[0.99]"
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => toggle(row)}
              >
                <KindIcon row={row} />
                <span className="min-w-0 truncate text-[16px] text-lg-ink">{row.name}</span>
                <StatusPill status={row.status} />
                <span className="shrink-0 text-[13px] text-lg-muted">{toolCount(row.tools.length)}</span>
              </button>
              <Primary row={row} writable={writable} />
            </div>
            {open ? (
              <div id={panelId} className="grid gap-3 border-t border-lg-hairline px-5 py-4">
                <p className="break-all text-[13px] text-lg-body">{row.kind === "gmail" ? "Gmail drafts" : row.kind === "web" ? "Public web search and fetch" : row.url}</p>
                {row.kind === "gmail" && row.accountEmail ? <p className="text-[13px] text-lg-ink">Account {row.accountEmail}</p> : null}
                <p className="text-[12px] text-lg-muted">
                  {authLine(row)} · last sync {row.lastSyncAt ? formatWhen(row.lastSyncAt) : "never"}
                </p>
                {row.statusMessage ? <p className="text-[13px] text-lg-ink">{row.statusMessage}</p> : null}
                <DetailActions row={row} writable={writable} />
                <ToolsTable
                  row={row}
                  owner={owner}
                  writable={writable}
                  descriptions={descriptions}
                  onToggleDescription={(name) => setDescriptions((current) => ({ ...current, [`${row.id}/${name}`]: !current[`${row.id}/${name}`] }))}
                />
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function Primary({ row, writable }: { row: ConnectorRow; writable: boolean }) {
  if (!writable || row.url === "mock://local" || row.kind === "web") return null;
  if (row.authType === "oauth" && row.status !== "ok") {
    return (
      <Button asChild variant="black" size="sm">
        <a href={signInHref(row)}>Sign in</a>
      </Button>
    );
  }
  return (
    <form action={syncConnectorAction}>
      <input type="hidden" name="connectorId" value={row.id} />
      <Button type="submit" variant="raised" size="sm">
        Sync now
      </Button>
    </form>
  );
}

function DetailActions({ row, writable }: { row: ConnectorRow; writable: boolean }) {
  if (!writable || row.url === "mock://local" || row.authType !== "oauth") return null;
  return (
    <div className="flex flex-wrap gap-2">
      {row.status === "ok" ? (
        <Button asChild variant="raised" size="sm">
          <a href={signInHref(row)}>Reconnect</a>
        </Button>
      ) : null}
      <form action={disconnectConnectorAction}>
        <input type="hidden" name="connectorId" value={row.id} />
        <Button type="submit" variant="ghost" size="sm">
          Disconnect
        </Button>
      </form>
    </div>
  );
}

function ToolsTable({
  row,
  owner,
  writable,
  descriptions,
  onToggleDescription,
}: {
  row: ConnectorRow;
  owner: boolean;
  writable: boolean;
  descriptions: Record<string, boolean>;
  onToggleDescription: (name: string) => void;
}) {
  if (row.tools.length === 0) return <p className="text-[13px] text-lg-muted">No tools yet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="sf-tools text-left text-[14px]">
        <thead className="text-[12px] text-lg-muted">
          <tr>
            <th className="sf-tool py-2 pr-3 text-left font-medium">Tool</th>
            <th className="sf-fit py-2 pr-3 text-left font-medium">Hints</th>
            <th className="sf-fit py-2 pr-3 text-left font-medium">Effect</th>
            <th className="sf-fit py-2 text-left font-medium">Allow</th>
          </tr>
        </thead>
        <tbody>
          {row.tools.map((tool) => {
            const key = `${row.id}/${tool.name}`;
            const full = descriptions[key] === true;
            return (
              <tr key={tool.name} className="border-t border-lg-hairline align-top">
                <td className="sf-tool py-2 pr-3">
                  <div className="sf-tool-copy">
                    <p className="text-lg-ink">{tool.name}</p>
                    {tool.description ? (
                      <button
                        type="button"
                        className={`mt-0.5 w-full text-left text-[12px] text-lg-muted ${full ? "" : "sf-clamp-2"}`}
                        title={tool.description}
                        onClick={() => onToggleDescription(tool.name)}
                      >
                        {tool.description}
                      </button>
                    ) : null}
                  </div>
                </td>
                <td className="sf-fit sf-hints py-2 pr-3 text-[12px] text-lg-muted">
                  {row.url === "mock://local" ? (tool.readOnlyHint ? "hint: read-only" : "mock") : hintLabel(tool)}
                  {tool.untrusted ? " · untrusted" : ""}
                </td>
                <td className="sf-fit py-2 pr-3">
                  {owner ? (
                    <form action={setToolEffectAction} className="grid w-max justify-items-start gap-1.5">
                      <input type="hidden" name="connectorId" value={row.id} />
                      <input type="hidden" name="tool" value={tool.name} />
                      <select name="effect" defaultValue={tool.effectOverride ?? ""} aria-label={`${tool.name} effect`} className="sf-field sf-effect">
                        <option value="">Server hint</option>
                        <option value="read-only">Read-only</option>
                        <option value="write">Write</option>
                        <option value="destructive">Destructive</option>
                      </select>
                      <Button type="submit" variant="ghost" size="sm">
                        Save
                      </Button>
                    </form>
                  ) : (
                    <span className="text-[12px] text-lg-muted">{tool.effectOverride ?? "server hint"}</span>
                  )}
                </td>
                <td className="sf-fit py-2">
                  {writable ? (
                    <form action={setToolAllowedAction}>
                      <input type="hidden" name="connectorId" value={row.id} />
                      <input type="hidden" name="tool" value={tool.name} />
                      <input type="hidden" name="allowed" value={tool.allowed === false ? "1" : "0"} />
                      <Button type="submit" variant="ghost" size="sm">
                        {tool.allowed === false ? "Allow" : "Disallow"}
                      </Button>
                    </form>
                  ) : (
                    <span className="text-[12px] text-lg-muted">{tool.allowed === false ? "no" : "yes"}</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function KindIcon({ row }: { row: ConnectorRow }) {
  const Icon = row.kind === "gmail" ? Mail : row.kind === "web" ? Globe : row.url === "mock://local" ? StickyNote : Plug;
  const label = row.kind === "gmail" ? "Gmail" : row.kind === "web" ? "Web" : row.url === "mock://local" ? "Mock" : "MCP";
  return (
    <span className="grid size-8 shrink-0 place-items-center rounded-[var(--lg-radius-row)] border border-lg-hairline bg-white text-lg-ink" title={label}>
      <Icon aria-hidden="true" className="size-4" />
    </span>
  );
}

function StatusPill({ status }: { status: ConnectorRow["status"] }) {
  const tone = status === "ok" ? "bg-[#e7eef6]" : status === "error" ? "bg-[#f6ebe8]" : "bg-white";
  return <span className={`shrink-0 rounded-pill border border-lg-hairline px-2 py-0.5 text-[12px] text-lg-ink ${tone}`}>{statusLabel(status)}</span>;
}

function isOpen(row: ConnectorRow, addedId: string | undefined, memory: Memory): boolean {
  if (memory.closed.includes(row.id)) return false;
  if (memory.open.includes(row.id)) return true;
  if (addedId && row.id === addedId) return true;
  return row.status === "needs_signin" || row.status === "error";
}

function toolCount(count: number): string {
  return count === 1 ? "1 tool" : `${count} tools`;
}

function signInHref(row: ConnectorRow): string {
  const path = row.kind === "gmail" ? "/api/connectors/gmail/start" : "/api/connectors/oauth/start";
  return `${path}?connectorId=${row.id}`;
}

function authLine(row: ConnectorRow): string {
  if (row.kind === "gmail") return `Gmail · ${statusLabel(row.status)}`;
  if (row.kind === "web") return `Web · ${statusLabel(row.status)}`;
  if (row.authType === "oauth") return `OAuth · ${statusLabel(row.status)}`;
  if (row.authType === "bearer" || row.authSecretKey) return `${row.authSecretKey ?? "Bearer"}: ${row.secretSet ? "set" : "not set"}`;
  return "No auth";
}

function statusLabel(status: ConnectorRow["status"]): string {
  if (status === "ok") return "Connected";
  if (status === "needs_signin") return "Needs sign-in";
  return "Error";
}

function readMemory(): Memory | null {
  const fromHash = parseHash(window.location.hash);
  if (fromHash) return fromHash;
  try {
    const raw = sessionStorage.getItem(MEMORY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Memory;
    if (!parsed || !Array.isArray(parsed.open) || !Array.isArray(parsed.closed)) return null;
    return { open: parsed.open.filter((id) => typeof id === "string"), closed: parsed.closed.filter((id) => typeof id === "string") };
  } catch {
    return null;
  }
}

function writeMemory(memory: Memory) {
  sessionStorage.setItem(MEMORY_KEY, JSON.stringify(memory));
}

function parseHash(hash: string): Memory | null {
  if (!hash.startsWith("#open=") && !hash.includes(";closed=")) return null;
  const body = hash.slice(1);
  const openPart = body.split(";").find((part) => part.startsWith("open="))?.slice(5) ?? "";
  const closedPart = body.split(";").find((part) => part.startsWith("closed="))?.slice(7) ?? "";
  return {
    open: openPart ? openPart.split(",").filter(Boolean) : [],
    closed: closedPart ? closedPart.split(",").filter(Boolean) : [],
  };
}
