import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { ConnectorTool } from "@/domain/types";
import { isNeedsSignIn, isUnauthorized, needsSignInMessage } from "@/mcp/oauth";

export const DEFAULT_MCP_CALL_TIMEOUT_MS = 30_000;

export function mcpCallTimeoutMs(raw = process.env.MCP_CALL_TIMEOUT_MS): number {
  if (!raw || raw.trim() === "") return DEFAULT_MCP_CALL_TIMEOUT_MS;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_MCP_CALL_TIMEOUT_MS;
  return value;
}

export function assertStreamableUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "URL must be an http or https address.";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "Connectors use streamable HTTP only.";
  return null;
}

export interface McpSyncResult {
  tools?: ConnectorTool[];
  error?: string;
}

/** List tools from a streamable-http MCP server. Every external tool is untrusted content. */
export async function syncStreamableHttp(
  url: string,
  secret: string | null,
  auth?: { refresh?: () => Promise<string | null>; signInName?: string },
): Promise<McpSyncResult> {
  try {
    const listed = await withAuth(url, secret, auth, (client) => client.listTools());
    const tools = listed.tools.map((tool) => {
      const readOnlyHint = tool.annotations?.readOnlyHint === true;
      const destructiveHint = tool.annotations?.destructiveHint === true;
      return {
        name: tool.name,
        description: tool.description ?? "",
        readOnlyHint: readOnlyHint || undefined,
        destructiveHint: destructiveHint || undefined,
        inputSchema: tool.inputSchema,
        allowed: true,
        untrusted: true,
      };
    });
    return { tools };
  } catch (error) {
    return { error: mcpError(error) };
  }
}

/** Keep the owner's allow flag and effect override when the server is synced again. */
export function mergeSyncedTools(previous: ConnectorTool[], incoming: ConnectorTool[]): ConnectorTool[] {
  return incoming.map((tool) => {
    const prior = previous.find((item) => item.name === tool.name);
    return {
      ...tool,
      untrusted: true,
      allowed: prior?.allowed ?? tool.allowed ?? true,
      effectOverride: prior?.effectOverride,
    };
  });
}

export async function callStreamableTool(input: {
  url: string;
  secret: string | null;
  name: string;
  args: unknown;
  timeoutMs: number;
  refresh?: () => Promise<string | null>;
  signInName?: string;
  /** Sent as Idempotency-Key. Gmail drafts do not accept one; the stored row is the guard. */
  idempotencyKey?: string;
}): Promise<{ result?: unknown; error?: string }> {
  if (input.signInName && !input.secret) return { error: needsSignInMessage(input.signInName) };
  const timer = new Promise<never>((_, reject) => {
    setTimeout(() => reject(new Error(`MCP call timed out after ${input.timeoutMs}ms`)), input.timeoutMs);
  });
  try {
    const result = await Promise.race([
      withAuth(input.url, input.secret, { refresh: input.refresh, signInName: input.signInName, idempotencyKey: input.idempotencyKey }, (client) =>
        client.callTool(
          { name: input.name, arguments: asArgs(input.args) },
          undefined,
          { timeout: input.timeoutMs },
        ),
      ),
      timer,
    ]);
    if (result.isError) return { error: plainContent(result.content) || "Tool returned an error" };
    return { result: plainContent(result.content) };
  } catch (error) {
    const message = mcpError(error);
    return { error: message.includes("timed out") ? `MCP call timed out after ${input.timeoutMs}ms` : message };
  }
}

async function withAuth<T>(
  url: string,
  secret: string | null,
  auth: { refresh?: () => Promise<string | null>; signInName?: string; idempotencyKey?: string } | undefined,
  run: (client: Client) => Promise<T>,
): Promise<T> {
  try {
    return await withClient(url, secret, auth?.idempotencyKey, run);
  } catch (error) {
    const message = mcpError(error, secret);
    if (!auth?.refresh || !isUnauthorized(message)) throw new Error(message);
    const next = await auth.refresh();
    if (!next) throw new Error(auth.signInName ? needsSignInMessage(auth.signInName) : message);
    try {
      return await withClient(url, next, auth.idempotencyKey, run);
    } catch (retryError) {
      const retry = mcpError(retryError, next);
      if (isUnauthorized(retry) && auth.signInName) throw new Error(needsSignInMessage(auth.signInName));
      throw new Error(retry);
    }
  }
}

async function withClient<T>(url: string, secret: string | null, idempotencyKey: string | undefined, run: (client: Client) => Promise<T>): Promise<T> {
  const headers: Record<string, string> = {};
  if (secret) headers.Authorization = `Bearer ${secret}`;
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: Object.keys(headers).length > 0 ? { headers } : undefined,
  });
  const client = new Client({ name: "sightform", version: "0.1.0" });
  await client.connect(transport);
  try {
    return await run(client);
  } finally {
    await client.close().catch(() => undefined);
  }
}

function asArgs(args: unknown): Record<string, unknown> {
  if (args && typeof args === "object" && !Array.isArray(args)) return args as Record<string, unknown>;
  return {};
}

function plainContent(content: unknown): string {
  if (!Array.isArray(content)) return JSON.stringify(content ?? null);
  const text = content.flatMap((part) => {
    if (part && typeof part === "object" && "type" in part && part.type === "text" && "text" in part && typeof part.text === "string") {
      return [part.text];
    }
    return [];
  });
  return text.join("\n") || JSON.stringify(content);
}

function mcpError(error: unknown, secret?: string | null): string {
  const message = error instanceof Error && error.message ? error.message : "MCP request failed";
  if (!secret || secret.length < 8 || !message.includes(secret)) return message;
  return message.split(secret).join("[redacted]");
}
