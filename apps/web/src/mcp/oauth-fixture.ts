import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

export interface OAuthFixture {
  mcpUrl: string;
  origin: string;
  resourceOnAuthorize: boolean;
  resourceOnToken: boolean;
  close: () => Promise<void>;
}

/** Local authorization server plus an MCP endpoint that requires its tokens. */
export async function startOAuthFixture(options?: { oidcFallback?: boolean }): Promise<OAuthFixture> {
  const oidcFallback = options?.oidcFallback === true;
  const clients = new Map<string, { secret?: string; redirectUris: string[] }>();
  const codes = new Map<string, { clientId: string; challenge: string; redirectUri: string; resource: string }>();
  const refresh = new Map<string, { clientId: string; revoked: boolean }>();
  const access = new Set<string>();
  const sessions = new Map<string, { transport: StreamableHTTPServerTransport; mcp: McpServer }>();
  const seen = { resourceOnAuthorize: false, resourceOnToken: false };
  let origin = "";

  const httpServer: Server = createServer((req, res) => {
    const url = new URL(req.url || "/", origin || "http://127.0.0.1");
    void handle(req, res, url).catch(() => {
      if (!res.headersSent) res.writeHead(500).end();
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    if (url.pathname === "/.well-known/oauth-authorization-server") {
      if (oidcFallback) {
        res.writeHead(404).end("not found");
        return;
      }
      sendJson(res, metadata());
      return;
    }
    if (url.pathname === "/.well-known/openid-configuration") {
      sendJson(res, metadata());
      return;
    }
    if (url.pathname === "/.well-known/oauth-protected-resource") {
      sendJson(res, {
        resource: `${origin}/mcp`,
        authorization_servers: [origin],
        scopes_supported: ["mcp.read"],
        bearer_methods_supported: ["header"],
      });
      return;
    }
    if (url.pathname === "/register" && req.method === "POST") {
      const body = (await readJson(req)) as { redirect_uris?: string[] };
      const id = `client-${randomUUID()}`;
      const secret = `secret-${randomUUID()}`;
      clients.set(id, { secret, redirectUris: body.redirect_uris ?? [] });
      sendJson(res, { client_id: id, client_secret: secret, redirect_uris: body.redirect_uris ?? [] });
      return;
    }
    if (url.pathname === "/authorize") {
      const clientId = url.searchParams.get("client_id") || "";
      const challenge = url.searchParams.get("code_challenge") || "";
      const method = url.searchParams.get("code_challenge_method");
      const redirectUri = url.searchParams.get("redirect_uri") || "";
      const state = url.searchParams.get("state") || "";
      const resource = url.searchParams.get("resource") || "";
      if (resource) seen.resourceOnAuthorize = true;
      if (!clients.has(clientId) || method !== "S256" || !challenge || !redirectUri) {
        res.writeHead(400).end("invalid authorize request");
        return;
      }
      const code = randomBytes(16).toString("base64url");
      codes.set(code, { clientId, challenge, redirectUri, resource });
      const back = new URL(redirectUri);
      back.searchParams.set("code", code);
      back.searchParams.set("state", state);
      res.writeHead(302, { location: back.toString() }).end();
      return;
    }
    if (url.pathname === "/token" && req.method === "POST") {
      const form = await readForm(req);
      if (form.get("resource")) seen.resourceOnToken = true;
      const client = clients.get(form.get("client_id") || "");
      if (!client || (client.secret && form.get("client_secret") !== client.secret)) {
        sendJson(res, { error: "invalid_client" }, 401);
        return;
      }
      if (form.get("grant_type") === "authorization_code") {
        const code = codes.get(form.get("code") || "");
        codes.delete(form.get("code") || "");
        const verifier = form.get("code_verifier") || "";
        const challenge = createHash("sha256").update(verifier).digest("base64url");
        if (!code || code.challenge !== challenge || code.redirectUri !== form.get("redirect_uri") || code.resource !== form.get("resource")) {
          sendJson(res, { error: "invalid_grant" }, 400);
          return;
        }
        sendJson(res, issue(clientIdOf(form)));
        return;
      }
      if (form.get("grant_type") === "refresh_token") {
        const row = refresh.get(form.get("refresh_token") || "");
        if (!row || row.revoked) {
          sendJson(res, { error: "invalid_grant" }, 400);
          return;
        }
        sendJson(res, issue(row.clientId, form.get("refresh_token") || undefined));
        return;
      }
      sendJson(res, { error: "unsupported_grant_type" }, 400);
      return;
    }
    if (url.pathname === "/revoke" && req.method === "POST") {
      const form = await readForm(req);
      const token = form.get("token") || "";
      const row = refresh.get(token);
      if (row) row.revoked = true;
      access.delete(token);
      res.writeHead(200).end();
      return;
    }
    if (url.pathname === "/mcp") {
      const header = req.headers.authorization || "";
      const token = header.startsWith("Bearer ") ? header.slice(7) : "";
      if (!access.has(token)) {
        res
          .writeHead(401, {
            "www-authenticate": `Bearer realm="mcp", resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
          })
          .end("unauthorized");
        return;
      }
      await serveMcp(req, res);
      return;
    }
    res.writeHead(404).end("not found");
  }

  function metadata() {
    return {
      issuer: origin,
      authorization_endpoint: `${origin}/authorize`,
      token_endpoint: `${origin}/token`,
      registration_endpoint: `${origin}/register`,
      revocation_endpoint: `${origin}/revoke`,
      code_challenge_methods_supported: ["S256"],
      scopes_supported: ["mcp.read"],
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
    };
  }

  function issue(clientId: string, existingRefresh?: string) {
    const accessToken = `access-${randomUUID()}`;
    const refreshToken = existingRefresh || `refresh-${randomUUID()}`;
    access.add(accessToken);
    if (!refresh.has(refreshToken)) refresh.set(refreshToken, { clientId, revoked: false });
    return { access_token: accessToken, refresh_token: refreshToken, token_type: "Bearer", expires_in: 3600, scope: "mcp.read" };
  }

  function clientIdOf(form: URLSearchParams): string {
    return form.get("client_id") || "";
  }

  async function serveMcp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const sessionId = headerValue(req.headers["mcp-session-id"]);
    const existing = sessionId ? sessions.get(sessionId) : undefined;
    if (existing) {
      await existing.transport.handleRequest(req, res);
      return;
    }
    const mcp = new McpServer({ name: "oauth-fixture", version: "0.0.1" });
    mcp.registerTool(
      "read_wiki_contents",
      { description: "Read a public page", inputSchema: { topic: z.string() }, annotations: { readOnlyHint: true } },
      async ({ topic }) => ({ content: [{ type: "text" as const, text: `notes about ${topic}` }] }),
    );
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (id) => {
        sessions.set(id, { transport, mcp });
      },
    });
    transport.onclose = () => {
      if (transport.sessionId) sessions.delete(transport.sessionId);
    };
    await mcp.connect(transport);
    await transport.handleRequest(req, res);
  }

  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
  const address = httpServer.address();
  const port = address && typeof address === "object" ? address.port : 0;
  origin = `http://127.0.0.1:${port}`;
  return {
    get mcpUrl() {
      return `${origin}/mcp`;
    },
    origin,
    get resourceOnAuthorize() {
      return seen.resourceOnAuthorize;
    },
    get resourceOnToken() {
      return seen.resourceOnToken;
    },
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

function sendJson(res: ServerResponse, body: unknown, status = 200): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json" }).end(payload);
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const text = await readBody(req);
  return text ? (JSON.parse(text) as unknown) : {};
}

async function readForm(req: IncomingMessage): Promise<URLSearchParams> {
  return new URLSearchParams(await readBody(req));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
