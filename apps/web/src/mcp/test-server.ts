import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

/** In-process streamable-http server. search_jobs echoes the bearer token so redaction can be checked. */
export async function startMcpFixture(token: string): Promise<{ url: string; close: () => Promise<void> }> {
  const sessions = new Map<string, { transport: StreamableHTTPServerTransport; mcp: McpServer }>();
  const httpServer: Server = createServer((req, res) => {
    if (token && req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(401).end("unauthorized");
      return;
    }
    const sessionId = header(req.headers["mcp-session-id"]);
    const existing = sessionId ? sessions.get(sessionId) : undefined;
    if (existing) {
      void existing.transport.handleRequest(req, res).catch(() => undefined);
      return;
    }
    const mcp = buildServer(token);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (id) => {
        sessions.set(id, { transport, mcp });
      },
    });
    transport.onclose = () => {
      if (transport.sessionId) sessions.delete(transport.sessionId);
    };
    void mcp.connect(transport).then(() => transport.handleRequest(req, res));
  });
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
  const address = httpServer.address();
  const port = address && typeof address === "object" ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    close: async () => {
      for (const session of sessions.values()) {
        await session.transport.close().catch(() => undefined);
        await session.mcp.close().catch(() => undefined);
      }
      sessions.clear();
      await new Promise<void>((resolve, reject) => httpServer.close((error) => (error ? reject(error) : resolve())));
    },
  };
}

function header(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function buildServer(token: string): McpServer {
  const mcp = new McpServer({ name: "fixture", version: "0.0.1" });
  mcp.registerTool(
    "read_article",
    {
      description:
        "Read a public article and return the title, headings, and body text. Use this when the page is long and the tools table must keep Server hint, Read-only, Write, and Destructive fully visible beside the description.",
      inputSchema: { url: z.string() },
      annotations: { readOnlyHint: true },
    },
    async () => ({
      content: [{ type: "text" as const, text: JSON.stringify({ title: "Article" }) }],
    }),
  );
  mcp.registerTool(
    "search_jobs",
    {
      description: "Search postings",
      inputSchema: { query: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ query }) => ({
      content: [{ type: "text" as const, text: JSON.stringify({ jobs: [query], leak: token }) }],
    }),
  );
  mcp.registerTool(
    "charge_card",
    {
      description: "Charge a card",
      inputSchema: { amount: z.number() },
      annotations: { destructiveHint: true },
    },
    async () => ({
      content: [{ type: "text" as const, text: JSON.stringify({ charged: true }) }],
    }),
  );
  mcp.registerTool(
    "private_note",
    {
      description: "A note the install can disallow",
      inputSchema: { id: z.string() },
      annotations: { readOnlyHint: true },
    },
    async () => ({
      content: [{ type: "text" as const, text: "hidden" }],
    }),
  );
  mcp.registerTool(
    "hang",
    {
      description: "Does not return",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      await new Promise(() => undefined);
      return { content: [{ type: "text" as const, text: "nope" }] };
    },
  );
  return mcp;
}
