import { createHash, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

export interface GmailFixture {
  origin: string;
  capturedRaw: string | null;
  draftPosts: number;
  listGets: number;
  close: () => Promise<void>;
}

/** Local stand-in for Google's token and Gmail draft endpoints. */
export async function startGmailFixture(port = 0): Promise<GmailFixture> {
  let capturedRaw: string | null = null;
  let draftPosts = 0;
  let listGets = 0;
  const codes = new Map<string, string>();
  const httpServer = createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500).end();
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (url.pathname === "/authorize") {
      const redirectUri = url.searchParams.get("redirect_uri") || "";
      const state = url.searchParams.get("state") || "";
      const challenge = url.searchParams.get("code_challenge") || "";
      const code = randomUUID();
      codes.set(code, challenge);
      const back = new URL(redirectUri);
      back.searchParams.set("code", code);
      back.searchParams.set("state", state);
      res.writeHead(302, { location: back.toString() }).end();
      return;
    }
    if (url.pathname === "/token" && req.method === "POST") {
      const form = new URLSearchParams(await readBody(req));
      if (form.get("grant_type") === "refresh_token") {
        if (!form.get("refresh_token")) {
          sendJson(res, { error: "invalid_grant" }, 400);
          return;
        }
        sendJson(res, { access_token: `access-${randomUUID()}`, expires_in: 3600, token_type: "Bearer" });
        return;
      }
      const challenge = codes.get(form.get("code") || "");
      const verifier = form.get("code_verifier") || "";
      const hashed = createHash("sha256").update(verifier).digest("base64url");
      if (!challenge || hashed !== challenge || !form.get("client_secret")) {
        sendJson(res, { error: "invalid_grant" }, 400);
        return;
      }
      sendJson(res, { access_token: `access-${randomUUID()}`, refresh_token: `refresh-${randomUUID()}`, expires_in: 30, token_type: "Bearer" });
      return;
    }
    if (url.pathname === "/revoke") {
      res.writeHead(200).end();
      return;
    }
    if (url.pathname === "/gmail/v1/users/me/profile") {
      sendJson(res, { emailAddress: "ada@example.com" });
      return;
    }
    if (url.pathname === "/gmail/v1/users/me/drafts" && req.method === "POST") {
      const body = JSON.parse(await readBody(req)) as { message?: { raw?: string } };
      capturedRaw = body.message?.raw ?? null;
      draftPosts += 1;
      sendJson(res, { id: "draft-e2e-1", message: { id: "msg-1" } });
      return;
    }
    if (url.pathname === "/gmail/v1/users/me/drafts") {
      listGets += 1;
      sendJson(res, { drafts: [{ id: "draft-e2e-1" }] });
      return;
    }
    res.writeHead(404).end();
  }

  await new Promise<void>((resolve) => httpServer.listen(port, "127.0.0.1", () => resolve()));
  const address = httpServer.address();
  const bound = address && typeof address === "object" ? address.port : port;
  return {
    origin: `http://127.0.0.1:${bound}`,
    get capturedRaw() {
      return capturedRaw;
    },
    get draftPosts() {
      return draftPosts;
    },
    get listGets() {
      return listGets;
    },
    close: () =>
      new Promise((resolve, reject) => {
        httpServer.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

function sendJson(res: ServerResponse, body: unknown, status = 200): void {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
