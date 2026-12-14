import { createHash, randomBytes } from "node:crypto";
import type { Connector, ConnectorOAuth } from "@/domain/types";
import type { SecretStore } from "@/seams/secrets";

/** Browser-facing origin. Next's request.url can say localhost while the cookie was set on 127.0.0.1. */
export function requestOrigin(request: Request): string {
  const configured = process.env.APP_ORIGIN?.trim().replace(/\/$/, "");
  if (configured) return configured;
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  if (!host) return new URL(request.url).origin;
  const proto = request.headers.get("x-forwarded-proto") || new URL(request.url).protocol.replace(":", "") || "http";
  return `${proto}://${host}`;
}

export function needsSignInMessage(name: string): string {
  return `Connector ${name} needs sign-in`;
}

export function isNeedsSignIn(message: string | undefined): boolean {
  return Boolean(message && /^Connector .+ needs sign-in$/.test(message));
}

export function isUnauthorized(message: string | undefined): boolean {
  if (!message) return false;
  return /\b401\b|unauthorized/i.test(message);
}

export interface OAuthTokenSet {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  tokenType: string;
  scope?: string;
}

export interface OAuthTxn {
  state: string;
  connectorId: string;
  verifier: string;
  redirectUri: string;
  resource: string;
  tokenEndpoint: string;
  clientId: string;
}

interface ResourceMetadata {
  resource: string;
  authorizationServers: string[];
  scopes: string[];
}

interface ServerMetadata {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  revocationEndpoint?: string;
  scopes: string[];
}

export function tokenSecretKey(connectorId: string): string {
  return `connector/${connectorId}/oauth-token`;
}

export function clientSecretKey(connectorId: string): string {
  return `connector/${connectorId}/oauth-client-secret`;
}

function txnKey(state: string): string {
  return `oauth/txn/${state}`;
}

export function createPkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function resourceMetadataUrl(header: string | null): string | undefined {
  if (!header) return undefined;
  const quoted = header.match(/resource_metadata="([^"]+)"/i);
  if (quoted?.[1]) return quoted[1];
  const bare = header.match(/resource_metadata=([^\s,]+)/i);
  return bare?.[1];
}

export function protectedResourceUrls(resource: string, advertised?: string): string[] {
  if (advertised) return [advertised];
  const url = new URL(resource);
  const path = url.pathname.replace(/\/$/, "");
  const root = `${url.origin}/.well-known/oauth-protected-resource`;
  if (path && path !== "/") return [`${root}${path}`, root];
  return [root];
}

export function authorizationServerUrls(issuer: string): { rfc8414: string; oidc: string } {
  const url = new URL(issuer);
  const path = url.pathname.replace(/\/$/, "");
  const rfc8414 = path && path !== "/" ? `${url.origin}/.well-known/oauth-authorization-server${path}` : `${url.origin}/.well-known/oauth-authorization-server`;
  const oidc = `${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`;
  return { rfc8414, oidc };
}

export function connectorAuthKind(connector: Connector): "none" | "bearer" | "oauth" {
  if (connector.authType === "oauth" || connector.authType === "bearer" || connector.authType === "none") return connector.authType;
  if (connector.oauth?.clientId || connector.oauth?.tokenEndpoint) return "oauth";
  if (connector.authSecret) return "bearer";
  return "none";
}

export async function prepareSignIn(input: {
  connector: Connector;
  redirectUri: string;
  secrets: SecretStore;
  fetchImpl?: typeof fetch;
}): Promise<{ authorizationUrl: string; oauth: ConnectorOAuth }> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const probed = await fetchImpl(input.connector.url, { method: "POST", headers: { accept: "application/json, text/event-stream" } });
  const advertised = resourceMetadataUrl(probed.headers.get("www-authenticate"));
  const resource = await loadResource(input.connector.url, advertised, fetchImpl);
  const issuer = resource.authorizationServers[0];
  if (!issuer) throw new Error("Protected resource metadata was not found.");
  const server = await loadServer(issuer, fetchImpl);
  const manualId = input.connector.oauth?.clientId?.trim();
  let clientId = manualId || "";
  let clientSecret: string | undefined;
  if (!clientId) {
    if (!server.registrationEndpoint) throw new Error("This server has no dynamic registration. Enter a client id.");
    const registered = await registerClient(server.registrationEndpoint, input.redirectUri, fetchImpl);
    clientId = registered.clientId;
    clientSecret = registered.clientSecret;
  } else {
    clientSecret = await readOptional(input.secrets, clientSecretKey(input.connector.id));
  }
  if (clientSecret) await input.secrets.set({ key: clientSecretKey(input.connector.id) }, clientSecret);
  const { verifier, challenge } = createPkce();
  const state = randomBytes(24).toString("base64url");
  const scopes = input.connector.oauth?.scopes || resource.scopes[0] || server.scopes[0] || "";
  const oauth: ConnectorOAuth = {
    clientId,
    resource: resource.resource || input.connector.url,
    authorizationEndpoint: server.authorizationEndpoint,
    tokenEndpoint: server.tokenEndpoint,
    revocationEndpoint: server.revocationEndpoint,
    scopes: scopes || undefined,
  };
  const txn: OAuthTxn = {
    state,
    connectorId: input.connector.id,
    verifier,
    redirectUri: input.redirectUri,
    resource: oauth.resource || input.connector.url,
    tokenEndpoint: server.tokenEndpoint,
    clientId,
  };
  await input.secrets.set({ key: txnKey(state) }, JSON.stringify(txn));
  return { authorizationUrl: authorizationUrl(oauth, txn, challenge), oauth };
}

export async function completeSignIn(input: {
  state: string | null;
  code: string | null;
  oauthError: string | null;
  secrets: SecretStore;
  fetchImpl?: typeof fetch;
}): Promise<{ connectorId: string }> {
  if (input.oauthError) throw new Error("Sign-in was denied.");
  if (!input.state || !input.code) throw new Error("Sign-in state did not match.");
  const raw = await readOptional(input.secrets, txnKey(input.state));
  if (!raw) throw new Error("Sign-in state did not match.");
  const txn = JSON.parse(raw) as OAuthTxn;
  if (txn.state !== input.state) throw new Error("Sign-in state did not match.");
  const clientSecret = await readOptional(input.secrets, clientSecretKey(txn.connectorId));
  const token = await exchangeCode({
    tokenEndpoint: txn.tokenEndpoint,
    code: input.code,
    redirectUri: txn.redirectUri,
    clientId: txn.clientId,
    clientSecret,
    verifier: txn.verifier,
    resource: txn.resource,
    fetchImpl: input.fetchImpl ?? fetch,
  });
  await input.secrets.set({ key: tokenSecretKey(txn.connectorId) }, JSON.stringify(token));
  await input.secrets.delete({ key: txnKey(input.state) });
  return { connectorId: txn.connectorId };
}

export async function disconnectOAuth(connector: Connector, secrets: SecretStore, fetchImpl: typeof fetch = fetch): Promise<void> {
  const raw = await readOptional(secrets, tokenSecretKey(connector.id));
  const token = raw ? (JSON.parse(raw) as OAuthTokenSet) : null;
  const clientSecret = await readOptional(secrets, clientSecretKey(connector.id));
  const endpoint = connector.oauth?.revocationEndpoint;
  if (endpoint && token && connector.oauth?.clientId) {
    if (token.refreshToken) await revoke(endpoint, token.refreshToken, "refresh_token", connector.oauth.clientId, clientSecret, fetchImpl);
    if (token.accessToken) await revoke(endpoint, token.accessToken, "access_token", connector.oauth.clientId, clientSecret, fetchImpl);
  }
  await secrets.delete({ key: tokenSecretKey(connector.id) });
}

/** Bearer for a call. OAuth tokens refresh once when they are near expiry or when forced. */
export async function connectorBearer(
  connector: Connector,
  secrets: SecretStore | undefined,
  options?: { forceRefresh?: boolean; fetchImpl?: typeof fetch },
): Promise<string | null> {
  if (connectorAuthKind(connector) !== "oauth") {
    if (!connector.authSecret || !secrets) return null;
    try {
      return await secrets.get(connector.authSecret);
    } catch {
      return null;
    }
  }
  if (!secrets) return null;
  const raw = await readOptional(secrets, tokenSecretKey(connector.id));
  if (!raw) return null;
  const token = JSON.parse(raw) as OAuthTokenSet;
  const due = options?.forceRefresh || tokenDue(token);
  if (!due) return token.accessToken;
  if (!token.refreshToken || !connector.oauth?.tokenEndpoint || !connector.oauth.clientId) return null;
  const clientSecret = await readOptional(secrets, clientSecretKey(connector.id));
  const next = await refreshToken({
    tokenEndpoint: connector.oauth.tokenEndpoint,
    refreshToken: token.refreshToken,
    clientId: connector.oauth.clientId,
    clientSecret,
    resource: connector.oauth.resource,
    fetchImpl: options?.fetchImpl ?? fetch,
  });
  if (!next) return null;
  await secrets.set({ key: tokenSecretKey(connector.id) }, JSON.stringify(next));
  return next.accessToken;
}

function tokenDue(token: OAuthTokenSet, now = Date.now()): boolean {
  if (!token.expiresAt) return false;
  return token.expiresAt - now < 60_000;
}

function authorizationUrl(oauth: ConnectorOAuth, txn: OAuthTxn, challenge: string): string {
  const url = new URL(oauth.authorizationEndpoint || "");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", txn.clientId);
  url.searchParams.set("redirect_uri", txn.redirectUri);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", txn.state);
  url.searchParams.set("resource", txn.resource);
  if (oauth.scopes) url.searchParams.set("scope", oauth.scopes);
  return url.toString();
}

async function loadResource(mcpUrl: string, advertised: string | undefined, fetchImpl: typeof fetch): Promise<ResourceMetadata> {
  let last = "Protected resource metadata was not found.";
  for (const url of protectedResourceUrls(mcpUrl, advertised)) {
    const response = await fetchImpl(url);
    if (!response.ok) {
      last = "Protected resource metadata was not found.";
      continue;
    }
    const body = (await response.json()) as { resource?: string; authorization_servers?: string[]; scopes_supported?: string[] };
    return {
      resource: body.resource || mcpUrl,
      authorizationServers: body.authorization_servers ?? [],
      scopes: body.scopes_supported ?? [],
    };
  }
  throw new Error(last);
}

async function loadServer(issuer: string, fetchImpl: typeof fetch): Promise<ServerMetadata> {
  const urls = authorizationServerUrls(issuer);
  for (const url of [urls.rfc8414, urls.oidc]) {
    const response = await fetchImpl(url);
    if (!response.ok) continue;
    const body = (await response.json()) as {
      issuer?: string;
      authorization_endpoint?: string;
      token_endpoint?: string;
      registration_endpoint?: string;
      revocation_endpoint?: string;
      scopes_supported?: string[];
    };
    if (!body.authorization_endpoint || !body.token_endpoint) continue;
    return {
      issuer: body.issuer || issuer,
      authorizationEndpoint: body.authorization_endpoint,
      tokenEndpoint: body.token_endpoint,
      registrationEndpoint: body.registration_endpoint,
      revocationEndpoint: body.revocation_endpoint,
      scopes: body.scopes_supported ?? [],
    };
  }
  throw new Error("Authorization server metadata was not found.");
}

async function registerClient(endpoint: string, redirectUri: string, fetchImpl: typeof fetch): Promise<{ clientId: string; clientSecret?: string }> {
  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Sightform",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "client_secret_post",
    }),
  });
  if (!response.ok) throw new Error("Client registration failed.");
  const body = (await response.json()) as { client_id?: string; client_secret?: string };
  if (!body.client_id) throw new Error("Client registration failed.");
  return { clientId: body.client_id, clientSecret: body.client_secret };
}

async function exchangeCode(input: {
  tokenEndpoint: string;
  code: string;
  redirectUri: string;
  clientId: string;
  clientSecret?: string;
  verifier: string;
  resource: string;
  fetchImpl: typeof fetch;
}): Promise<OAuthTokenSet> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.redirectUri,
    client_id: input.clientId,
    code_verifier: input.verifier,
    resource: input.resource,
  });
  if (input.clientSecret) body.set("client_secret", input.clientSecret);
  return readTokenResponse(await input.fetchImpl(input.tokenEndpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body }));
}

async function refreshToken(input: {
  tokenEndpoint: string;
  refreshToken: string;
  clientId: string;
  clientSecret?: string;
  resource?: string;
  fetchImpl: typeof fetch;
}): Promise<OAuthTokenSet | null> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: input.refreshToken,
    client_id: input.clientId,
  });
  if (input.resource) body.set("resource", input.resource);
  if (input.clientSecret) body.set("client_secret", input.clientSecret);
  const response = await input.fetchImpl(input.tokenEndpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!response.ok) return null;
  try {
    return await readTokenResponse(response);
  } catch {
    return null;
  }
}

async function readTokenResponse(response: Response): Promise<OAuthTokenSet> {
  const body = (await response.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    token_type?: string;
    scope?: string;
    error?: string;
  };
  if (!response.ok || !body.access_token) throw new Error("Token exchange failed.");
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    expiresAt: typeof body.expires_in === "number" ? Date.now() + body.expires_in * 1000 : undefined,
    tokenType: body.token_type || "Bearer",
    scope: body.scope,
  };
}

async function revoke(endpoint: string, token: string, hint: string, clientId: string, clientSecret: string | undefined, fetchImpl: typeof fetch): Promise<void> {
  const body = new URLSearchParams({ token, token_type_hint: hint, client_id: clientId });
  if (clientSecret) body.set("client_secret", clientSecret);
  await fetchImpl(endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body }).catch(() => undefined);
}

async function readOptional(secrets: SecretStore, key: string): Promise<string | undefined> {
  try {
    return await secrets.get({ key });
  } catch {
    return undefined;
  }
}
