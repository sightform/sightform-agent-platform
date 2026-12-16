import { randomBytes } from "node:crypto";
import type { Connector, ConnectorOAuth, ConnectorTool } from "@/domain/types";
import { needsSignInMessage } from "@/mcp/oauth";
import { createPkce } from "@/mcp/oauth";
import { tokenSecretKey } from "@/mcp/oauth";
import type { SecretStore } from "@/seams/secrets";

/** Gmail compose scope only. This connector never sends mail. */
export const GMAIL_COMPOSE_SCOPE = "https://www.googleapis.com/auth/gmail.compose";

/** Append this path to APP_ORIGIN. Register that exact URI on the Google OAuth client. */
export const GMAIL_REDIRECT_PATH = "/api/connectors/gmail/callback";

const PROFILE_PATH = "/gmail/v1/users/me/profile";
const DRAFTS_PATH = "/gmail/v1/users/me/drafts";

export const GMAIL_TOOLS: ConnectorTool[] = [
  {
    name: "create_draft",
    description: "Save a Gmail draft. This does not send mail.",
    untrusted: true,
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string" },
        subject: { type: "string" },
        body: { type: "string" },
        cc: { type: "string" },
      },
      required: ["to", "subject", "body"],
    },
  },
  {
    name: "list_drafts",
    description: "List Gmail drafts.",
    readOnlyHint: true,
    untrusted: true,
    inputSchema: { type: "object", properties: {} },
  },
];

export function gmailRedirectUri(origin: string): string {
  return `${origin.replace(/\/$/, "")}${GMAIL_REDIRECT_PATH}`;
}

export function isGmailConnector(connector: Connector): boolean {
  return connector.kind === "gmail";
}

interface GmailEnv {
  clientId: string;
  clientSecret: string;
  authUrl: string;
  tokenUrl: string;
  apiBase: string;
  revokeUrl: string;
}

function gmailEnv(env: Record<string, string | undefined> = process.env): GmailEnv {
  return {
    clientId: env.GOOGLE_OAUTH_CLIENT_ID?.trim() ?? "",
    clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() ?? "",
    authUrl: env.GMAIL_AUTH_URL?.trim() || "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: env.GMAIL_TOKEN_URL?.trim() || "https://oauth2.googleapis.com/token",
    apiBase: (env.GMAIL_API_BASE?.trim() || "https://gmail.googleapis.com").replace(/\/$/, ""),
    revokeUrl: env.GMAIL_REVOKE_URL?.trim() || "https://oauth2.googleapis.com/revoke",
  };
}

function txnKey(state: string): string {
  return `gmail/txn/${state}`;
}

interface GmailTxn {
  state: string;
  connectorId: string;
  verifier: string;
  redirectUri: string;
}

interface StoredToken {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
}

export function headerValue(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

/** RFC 2822 text/plain message. Header fields cannot inject extra lines. */
export function rfc2822Draft(input: { to: string; subject: string; body: string; cc?: string }): string {
  const lines = [`To: ${headerValue(input.to)}`];
  if (input.cc?.trim()) lines.push(`Cc: ${headerValue(input.cc)}`);
  lines.push(`Subject: ${headerValue(input.subject)}`, "MIME-Version: 1.0", 'Content-Type: text/plain; charset="UTF-8"', "", input.body);
  return lines.join("\r\n");
}

export function encodeRawMessage(message: string): string {
  return Buffer.from(message, "utf8").toString("base64url");
}

export async function beginGmailSignIn(input: {
  connector: Connector;
  origin: string;
  secrets: SecretStore;
  env?: Record<string, string | undefined>;
}): Promise<string> {
  const env = gmailEnv(input.env);
  if (!env.clientId || !env.clientSecret) throw new Error("Set GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET.");
  const { verifier, challenge } = createPkce();
  const state = randomBytes(24).toString("base64url");
  const redirectUri = gmailRedirectUri(input.origin);
  const txn: GmailTxn = { state, connectorId: input.connector.id, verifier, redirectUri };
  await input.secrets.set({ key: txnKey(state) }, JSON.stringify(txn));
  const url = new URL(env.authUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", env.clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("scope", GMAIL_COMPOSE_SCOPE);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", state);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  return url.toString();
}

export async function completeGmailSignIn(input: {
  state: string | null;
  code: string | null;
  oauthError: string | null;
  secrets: SecretStore;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}): Promise<{ connectorId: string; accountEmail: string; oauth: ConnectorOAuth }> {
  if (input.oauthError) throw new Error("Gmail sign-in was denied.");
  if (!input.state || !input.code) throw new Error("Gmail sign-in state did not match.");
  let raw: string;
  try {
    raw = await input.secrets.get({ key: txnKey(input.state) });
  } catch {
    throw new Error("Gmail sign-in state did not match.");
  }
  const txn = JSON.parse(raw) as GmailTxn;
  if (txn.state !== input.state) throw new Error("Gmail sign-in state did not match.");
  const env = gmailEnv(input.env);
  const fetchImpl = input.fetchImpl ?? fetch;
  const token = await exchangeCode({ env, code: input.code, redirectUri: txn.redirectUri, verifier: txn.verifier, fetchImpl });
  const accountEmail = await readProfile(env, token.accessToken, fetchImpl);
  await input.secrets.set({ key: tokenSecretKey(txn.connectorId) }, JSON.stringify(token));
  await input.secrets.delete({ key: txnKey(input.state) });
  return {
    connectorId: txn.connectorId,
    accountEmail,
    oauth: {
      clientId: env.clientId,
      scopes: GMAIL_COMPOSE_SCOPE,
      tokenEndpoint: env.tokenUrl,
      authorizationEndpoint: env.authUrl,
      revocationEndpoint: env.revokeUrl,
      accountEmail,
    },
  };
}

export async function disconnectGmail(connector: Connector, secrets: SecretStore, env?: Record<string, string | undefined>, fetchImpl: typeof fetch = fetch): Promise<void> {
  const settings = gmailEnv(env);
  let token: StoredToken | null = null;
  try {
    token = JSON.parse(await secrets.get({ key: tokenSecretKey(connector.id) })) as StoredToken;
  } catch {
    token = null;
  }
  if (token?.refreshToken && settings.clientId && settings.clientSecret) {
    const body = new URLSearchParams({ token: token.refreshToken });
    await fetchImpl(settings.revokeUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body }).catch(() => undefined);
  }
  await secrets.delete({ key: tokenSecretKey(connector.id) }).catch(() => undefined);
}

export async function callGmailTool(input: {
  connector: Connector;
  secrets: SecretStore | undefined;
  name: string;
  args: unknown;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}): Promise<{ result?: unknown; error?: string }> {
  if (!input.secrets) return { error: needsSignInMessage(input.connector.name) };
  const env = gmailEnv(input.env);
  const fetchImpl = input.fetchImpl ?? fetch;
  let access = await accessToken(input.connector, input.secrets, env, fetchImpl, false);
  if (!access) return { error: needsSignInMessage(input.connector.name) };
  let outcome = await dispatch(env, access, input.name, input.args, fetchImpl);
  if (outcome.unauthorized) {
    access = await accessToken(input.connector, input.secrets, env, fetchImpl, true);
    if (!access) return { error: needsSignInMessage(input.connector.name) };
    outcome = await dispatch(env, access, input.name, input.args, fetchImpl);
    if (outcome.unauthorized) return { error: needsSignInMessage(input.connector.name) };
  }
  return { result: outcome.result, error: outcome.error };
}

async function accessToken(connector: Connector, secrets: SecretStore, env: GmailEnv, fetchImpl: typeof fetch, force: boolean): Promise<string | null> {
  let token: StoredToken;
  try {
    token = JSON.parse(await secrets.get({ key: tokenSecretKey(connector.id) })) as StoredToken;
  } catch {
    return null;
  }
  const due = force || (typeof token.expiresAt === "number" && token.expiresAt - Date.now() < 60_000);
  if (!due) return token.accessToken;
  if (!token.refreshToken) return null;
  const next = await refreshAccess({ env, refreshToken: token.refreshToken, fetchImpl });
  if (!next) return null;
  const stored: StoredToken = { accessToken: next.accessToken, refreshToken: next.refreshToken || token.refreshToken, expiresAt: next.expiresAt };
  await secrets.set({ key: tokenSecretKey(connector.id) }, JSON.stringify(stored));
  return stored.accessToken;
}

async function dispatch(
  env: GmailEnv,
  accessToken: string,
  name: string,
  args: unknown,
  fetchImpl: typeof fetch,
): Promise<{ result?: unknown; error?: string; unauthorized?: boolean }> {
  const tool = name.includes("__") ? name.slice(name.lastIndexOf("__") + 2) : name;
  if (tool === "list_drafts") return listDrafts(env, accessToken, fetchImpl);
  if (tool === "create_draft") return createDraft(env, accessToken, args, fetchImpl);
  return { error: "Unknown Gmail tool" };
}

async function createDraft(env: GmailEnv, accessToken: string, args: unknown, fetchImpl: typeof fetch): Promise<{ result?: unknown; error?: string; unauthorized?: boolean }> {
  const record = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  const to = typeof record.to === "string" ? record.to : "";
  const subject = typeof record.subject === "string" ? record.subject : "";
  const body = typeof record.body === "string" ? record.body : "";
  const cc = typeof record.cc === "string" ? record.cc : undefined;
  if (!to || !subject || !body) return { error: "create_draft needs to, subject, and body." };
  const raw = encodeRawMessage(rfc2822Draft({ to, subject, body, cc }));
  const response = await fetchImpl(`${env.apiBase}${DRAFTS_PATH}`, {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: JSON.stringify({ message: { raw } }),
  });
  if (response.status === 401) return { unauthorized: true };
  if (!response.ok) return { error: "Gmail could not save the draft." };
  const payload = (await response.json()) as { id?: string };
  if (!payload.id) return { error: "Gmail could not save the draft." };
  return { result: { draftId: payload.id } };
}

async function listDrafts(env: GmailEnv, accessToken: string, fetchImpl: typeof fetch): Promise<{ result?: unknown; error?: string; unauthorized?: boolean }> {
  const response = await fetchImpl(`${env.apiBase}${DRAFTS_PATH}`, { headers: { authorization: `Bearer ${accessToken}` } });
  if (response.status === 401) return { unauthorized: true };
  if (!response.ok) return { error: "Gmail could not list drafts." };
  const payload = (await response.json()) as { drafts?: Array<{ id?: string }> };
  return { result: { drafts: (payload.drafts ?? []).map((item) => item.id).filter((id): id is string => Boolean(id)) } };
}

async function readProfile(env: GmailEnv, accessToken: string, fetchImpl: typeof fetch): Promise<string> {
  const response = await fetchImpl(`${env.apiBase}${PROFILE_PATH}`, { headers: { authorization: `Bearer ${accessToken}` } });
  if (!response.ok) return "";
  const payload = (await response.json()) as { emailAddress?: string };
  return payload.emailAddress ?? "";
}

async function exchangeCode(input: { env: GmailEnv; code: string; redirectUri: string; verifier: string; fetchImpl: typeof fetch }): Promise<StoredToken> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.redirectUri,
    client_id: input.env.clientId,
    client_secret: input.env.clientSecret,
    code_verifier: input.verifier,
  });
  return readToken(await input.fetchImpl(input.env.tokenUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body }));
}

async function refreshAccess(input: { env: GmailEnv; refreshToken: string; fetchImpl: typeof fetch }): Promise<StoredToken | null> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: input.refreshToken,
    client_id: input.env.clientId,
    client_secret: input.env.clientSecret,
  });
  const response = await input.fetchImpl(input.env.tokenUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body });
  if (!response.ok) return null;
  try {
    const token = await readToken(response);
    return { ...token, refreshToken: token.refreshToken || input.refreshToken };
  } catch {
    return null;
  }
}

async function readToken(response: Response): Promise<StoredToken> {
  const body = (await response.json()) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string };
  if (!response.ok || !body.access_token) throw new Error("Gmail token exchange failed.");
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    expiresAt: typeof body.expires_in === "number" ? Date.now() + body.expires_in * 1000 : undefined,
  };
}
