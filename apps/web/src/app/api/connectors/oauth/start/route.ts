import { connectorAuthKind, needsSignInMessage, prepareSignIn, requestOrigin } from "@/mcp/oauth";
import { getSecrets, getStore } from "@/server/container";
import { currentSession } from "@/server/session";
import { canWrite } from "@/domain/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await currentSession();
  const origin = requestOrigin(request);
  if (!session) return Response.redirect(new URL("/login", origin));
  if (!canWrite(session.role)) return Response.redirect(new URL("/connectors?error=You%20cannot%20sign%20in%20connectors", origin));
  const id = new URL(request.url).searchParams.get("connectorId") || "";
  const store = await getStore();
  const connector = await store.connectors.get(id);
  if (!connector || connectorAuthKind(connector) !== "oauth") {
    return Response.redirect(new URL("/connectors?error=That%20connector%20does%20not%20use%20OAuth", origin));
  }
  try {
    const prepared = await prepareSignIn({
      connector,
      redirectUri: `${origin}/api/connectors/oauth/callback`,
      secrets: getSecrets(),
    });
    await store.connectors.save({ ...connector, oauth: { ...connector.oauth, ...prepared.oauth }, authType: "oauth", status: "needs_signin", statusMessage: needsSignInMessage(connector.name) });
    return Response.redirect(prepared.authorizationUrl);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Sign-in could not start";
    return Response.redirect(new URL(`/connectors?error=${encodeURIComponent(message)}`, origin));
  }
}
