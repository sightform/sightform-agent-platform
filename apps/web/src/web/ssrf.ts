export type BlockReason = "loopback" | "private" | "link-local" | "internal";

const COMPOSE_HOSTS = new Set([
  "searxng",
  "postgres",
  "redis",
  "inngest",
  "web",
  "inngest-dev",
  "otel-collector",
  "host.docker.internal",
]);

export function blockReason(hostname: string): BlockReason | null {
  const host = hostname.trim().toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
  if (!host) return "internal";
  if (host === "localhost" || host.endsWith(".localhost")) return "loopback";
  if (COMPOSE_HOSTS.has(host) || host.endsWith(".internal")) return "internal";
  return ipBlock(host);
}

export function blockMessage(reason: BlockReason, redirect: boolean): string {
  if (redirect) return "Redirect to a private address was blocked.";
  if (reason === "loopback") return "Blocked loopback address.";
  if (reason === "link-local") return "Blocked link-local address.";
  if (reason === "internal") return "Blocked internal hostname.";
  return "Blocked private address.";
}

function ipBlock(host: string): BlockReason | null {
  const mapped = host.startsWith("::ffff:") ? host.slice("::ffff:".length) : host;
  const v4 = mapped.split(".").map((part) => Number(part));
  if (v4.length === 4 && v4.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)) {
    const [a, b] = v4;
    if (a === 127 || a === 0) return "loopback";
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return "private";
    if (a === 169 && b === 254) return "link-local";
    return null;
  }
  if (!host.includes(":")) return null;
  if (host === "::1" || host === "::") return "loopback";
  const head = host.split(":").find((part) => part.length > 0) ?? "0";
  const value = Number.parseInt(head, 16);
  if (Number.isNaN(value)) return null;
  if ((value & 0xfe00) === 0xfc00) return "private";
  if ((value & 0xffc0) === 0xfe80) return "link-local";
  return null;
}
