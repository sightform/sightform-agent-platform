import { lookup as dnsLookup } from "node:dns/promises";
import { htmlToText } from "@/web/html";
import { blockMessage, blockReason, type BlockReason } from "@/web/ssrf";

export const FETCH_MAX_BYTES = 1_048_576;
export const FETCH_TIMEOUT_MS = 10_000;
export const FETCH_MAX_REDIRECTS = 3;

export interface PublicFetchDeps {
  fetch?: typeof fetch;
  lookup?: (hostname: string) => Promise<string[]>;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  allowLoopback?: boolean;
}

export async function fetchPublic(input: string, allowlist: string[] | undefined, deps: PublicFetchDeps = {}): Promise<{ result?: { url: string; text: string }; error?: string }> {
  let current: URL;
  try {
    current = new URL(input);
  } catch {
    return { error: "Only http and https URLs can be fetched." };
  }
  if (current.protocol !== "http:" && current.protocol !== "https:") return { error: "Only http and https URLs can be fetched." };
  if (current.username || current.password) return { error: "URLs with a username or password are blocked." };
  const listed = normalizeAllowlist(allowlist);
  const fetchImpl = deps.fetch ?? fetch;
  const lookup = deps.lookup ?? defaultLookup;
  const timeoutMs = deps.timeoutMs ?? FETCH_TIMEOUT_MS;
  const maxBytes = deps.maxBytes ?? FETCH_MAX_BYTES;
  const maxRedirects = deps.maxRedirects ?? FETCH_MAX_REDIRECTS;
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const refused = allowlistRefusal(current, listed);
      if (refused) return { error: refused };
      const blocked = await destinationBlock(current, lookup, deps.allowLoopback === true);
      if (blocked && typeof blocked === "object") return { error: blocked.dns };
      if (blocked) return { error: blockMessage(blocked, hop > 0) };
      const response = await fetchImpl(current, { method: "GET", redirect: "manual", signal });
      if (response.status >= 300 && response.status < 400) {
        if (hop === maxRedirects) return { error: "Too many redirects." };
        const location = response.headers.get("location");
        if (!location) return { error: "Redirect was missing a location." };
        current = new URL(location, current);
        if (current.protocol !== "http:" && current.protocol !== "https:") return { error: "Only http and https URLs can be fetched." };
        continue;
      }
      if (!response.ok) return { error: `Fetch returned ${response.status}` };
      const length = Number(response.headers.get("content-length") ?? "");
      if (Number.isFinite(length) && length > maxBytes) return { error: "The page is larger than 1 MB." };
      const bytes = await readCapped(response, maxBytes);
      if (bytes === null) return { error: "The page is larger than 1 MB." };
      const type = response.headers.get("content-type") ?? "";
      const raw = new TextDecoder().decode(bytes);
      const text = /html/i.test(type) || /<\s*html[\s>]/i.test(raw.slice(0, 200)) ? htmlToText(raw) : raw.trim();
      if (!text) return { error: "The page had no readable text." };
      return { result: { url: current.toString(), text } };
    }
    return { error: "Too many redirects." };
  } catch (error) {
    if (isTimeout(error)) return { error: "The fetch timed out." };
    return { error: error instanceof Error ? error.message : "Fetch failed" };
  }
}

export function normalizeAllowlist(allowlist: string[] | undefined): string[] {
  return [...new Set((allowlist ?? []).map((entry) => entry.trim().toLowerCase().replace(/^\.+|\.+$/g, "")).filter(Boolean))];
}

function allowlistRefusal(url: URL, listed: string[]): string | null {
  if (listed.length === 0) return null;
  const host = url.hostname.toLowerCase();
  if (listed.some((entry) => host === entry || host.endsWith(`.${entry}`))) return null;
  return `web_fetch refused ${host}. It is not on this agent's domain allowlist.`;
}

async function destinationBlock(url: URL, lookup: (hostname: string) => Promise<string[]>, allowLoopback: boolean): Promise<BlockReason | { dns: string } | null> {
  const direct = blockReason(url.hostname);
  if (direct && !(allowLoopback && direct === "loopback")) return direct;
  if (ipLiteral(url.hostname)) return null;
  let addresses: string[] = [];
  try {
    addresses = await lookup(url.hostname);
  } catch {
    return { dns: "Could not resolve that host." };
  }
  for (const address of addresses) {
    const reason = blockReason(address);
    if (reason && !(allowLoopback && reason === "loopback")) return reason;
  }
  return null;
}

function ipLiteral(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host.includes(":")) return true;
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
}

async function defaultLookup(hostname: string): Promise<string[]> {
  const rows = await dnsLookup(hostname, { all: true, verbatim: true });
  return rows.map((row) => row.address);
}

async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  const reader = response.body?.getReader();
  if (!reader) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.byteLength > maxBytes ? null : bytes;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    total += next.value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(next.value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function isTimeout(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = "name" in error ? String(error.name) : "";
  return name === "TimeoutError" || name === "AbortError";
}
