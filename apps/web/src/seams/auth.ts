import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Session } from "@/domain/types";
import type { Store } from "@/seams/store";

export interface AuthProvider {
  id: string;
  handler: (req: Request) => Promise<Response>;
  getSession: (req: Request) => Promise<Session | null>;
}

export const SESSION_COOKIE = "sf_session";
const WEEK_SECONDS = 60 * 60 * 24 * 7;

export function authSecret(): string {
  const secret = process.env.AUTH_SECRET;
  if (secret && secret.length >= 16) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("AUTH_SECRET must be at least 16 characters");
  }
  return "dev-only-change-me-please";
}

export function signSession(userId: string, secret: string, now = Date.now()): string {
  const exp = now + WEEK_SECONDS * 1000;
  const payload = Buffer.from(JSON.stringify({ userId, exp })).toString("base64url");
  const sig = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function readSessionToken(token: string, secret: string, now = Date.now()): string | null {
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac("sha256", secret).update(payload).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString()) as { userId?: unknown; exp?: unknown };
    if (typeof data.userId !== "string" || typeof data.exp !== "number") return null;
    if (data.exp < now) return null;
    return data.userId;
  } catch {
    return null;
  }
}

function cookieValue(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key !== name) continue;
    return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return null;
}

function setCookie(token: string, maxAge: number): string {
  const secure = process.env.COOKIE_SECURE === "1" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

/**
 * Seam 2. Local email + password. The IdP (here, this adapter) proves identity.
 * Roles are read from the Store on every request.
 */
export function createLocalAuth(deps: { getStore: () => Promise<Store>; secret: string }): AuthProvider {
  return {
    id: "local",
    async getSession(req) {
      const token = cookieValue(req.headers.get("cookie"), SESSION_COOKIE);
      if (!token) return null;
      const userId = readSessionToken(token, deps.secret);
      if (!userId) return null;
      const user = await (await deps.getStore()).users.get(userId);
      if (!user) return null;
      return { userId: user.id, email: user.email, role: user.role };
    },
    async handler(req) {
      const url = new URL(req.url);
      const action = url.pathname.split("/").filter(Boolean).pop();
      const wantsJson = (req.headers.get("content-type") ?? "").includes("application/json");

      if (req.method === "GET" && action === "session") {
        const session = await this.getSession(req);
        return Response.json({ session });
      }

      if (req.method === "POST" && action === "logout") {
        return new Response(null, {
          status: 303,
          headers: {
            Location: "/login",
            "Set-Cookie": setCookie("", 0),
          },
        });
      }

      if (req.method === "POST" && action === "login") {
        const { email, password } = await readCredentials(req, wantsJson);
        const user = email && password ? await (await deps.getStore()).users.verifyPassword(email, password) : null;
        if (!user) {
          if (wantsJson) return Response.json({ error: "Invalid email or password" }, { status: 401 });
          return new Response(null, { status: 303, headers: { Location: "/login?error=1" } });
        }
        const headers = new Headers();
        headers.append("Set-Cookie", setCookie(signSession(user.id, deps.secret), WEEK_SECONDS));
        if (wantsJson) {
          return Response.json({ session: { userId: user.id, email: user.email, role: user.role } }, { headers });
        }
        headers.set("Location", "/agents");
        return new Response(null, { status: 303, headers });
      }

      return Response.json({ error: "Not found" }, { status: 404 });
    },
  };
}

const OIDC_STATE = "sf_oidc";

function issuerBase(issuer: string): string {
  return issuer.replace(/\/$/, "");
}

function redirectUri(req: Request, appUrl: string | undefined): string {
  const base = (appUrl || new URL(req.url).origin).replace(/\/$/, "");
  return `${base}/api/auth/callback`;
}

/**
 * Generic OIDC authorization code. The issuer proves the email.
 * The role still comes from the Store. A new email is stored as viewer.
 */
export function createOidcAuth(deps: {
  getStore: () => Promise<Store>;
  secret: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
  appUrl?: string;
  fetchImpl?: typeof fetch;
}): AuthProvider {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const issuer = issuerBase(deps.issuer);
  return {
    id: "oidc",
    async getSession(req) {
      const token = cookieValue(req.headers.get("cookie"), SESSION_COOKIE);
      if (!token) return null;
      const userId = readSessionToken(token, deps.secret);
      if (!userId) return null;
      const user = await (await deps.getStore()).users.get(userId);
      if (!user) return null;
      return { userId: user.id, email: user.email, role: user.role };
    },
    async handler(req) {
      const url = new URL(req.url);
      const action = url.pathname.split("/").filter(Boolean).pop();
      if (req.method === "GET" && action === "session") {
        return Response.json({ session: await this.getSession(req) });
      }
      if (req.method === "POST" && action === "logout") {
        return new Response(null, { status: 303, headers: { Location: "/login", "Set-Cookie": setCookie("", 0) } });
      }
      if (req.method === "GET" && action === "login") {
        const state = randomBytes(16).toString("base64url");
        const authorize = new URL(`${issuer}/authorize`);
        authorize.searchParams.set("response_type", "code");
        authorize.searchParams.set("client_id", deps.clientId);
        authorize.searchParams.set("redirect_uri", redirectUri(req, deps.appUrl));
        authorize.searchParams.set("scope", "openid email");
        authorize.searchParams.set("state", state);
        const headers = new Headers();
        headers.set("Location", authorize.toString());
        headers.append("Set-Cookie", `${OIDC_STATE}=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600`);
        return new Response(null, { status: 303, headers });
      }
      if (req.method === "GET" && action === "callback") {
        const state = url.searchParams.get("state") ?? "";
        const expected = cookieValue(req.headers.get("cookie"), OIDC_STATE);
        const code = url.searchParams.get("code") ?? "";
        if (!code || !state || state !== expected) {
          return new Response(null, { status: 303, headers: { Location: "/login?error=1" } });
        }
        const tokenResponse = await fetchImpl(`${issuer}/token`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code,
            client_id: deps.clientId,
            client_secret: deps.clientSecret,
            redirect_uri: redirectUri(req, deps.appUrl),
          }),
        });
        if (!tokenResponse.ok) return new Response(null, { status: 303, headers: { Location: "/login?error=1" } });
        const tokenBody = (await tokenResponse.json()) as { access_token?: unknown };
        const access = typeof tokenBody.access_token === "string" ? tokenBody.access_token : "";
        const info = await fetchImpl(`${issuer}/userinfo`, { headers: { Authorization: `Bearer ${access}` } });
        if (!info.ok) return new Response(null, { status: 303, headers: { Location: "/login?error=1" } });
        const profile = (await info.json()) as { email?: unknown };
        const email = typeof profile.email === "string" ? profile.email.trim().toLowerCase() : "";
        if (!email) return new Response(null, { status: 303, headers: { Location: "/login?error=1" } });
        const store = await deps.getStore();
        let user = await store.users.findByEmail(email);
        if (!user) {
          user = await store.users.create({ email, role: "viewer", password: randomBytes(24).toString("base64url") });
        }
        const headers = new Headers();
        headers.set("Location", "/agents");
        headers.append("Set-Cookie", setCookie(signSession(user.id, deps.secret), WEEK_SECONDS));
        headers.append("Set-Cookie", `${OIDC_STATE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
        return new Response(null, { status: 303, headers });
      }
      return Response.json({ error: "Not found" }, { status: 404 });
    },
  };
}

async function readCredentials(req: Request, json: boolean): Promise<{ email: string; password: string }> {
  if (json) {
    const body = (await req.json()) as { email?: unknown; password?: unknown };
    return { email: String(body.email ?? ""), password: String(body.password ?? "") };
  }
  const form = await req.formData();
  return { email: String(form.get("email") ?? ""), password: String(form.get("password") ?? "") };
}
