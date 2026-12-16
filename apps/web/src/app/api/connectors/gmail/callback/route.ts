import { completeGmailSignIn, GMAIL_TOOLS } from "@/gmail/gmail";
import { requestOrigin } from "@/mcp/oauth";
import { getSecrets, getStore } from "@/server/container";
import { authorize } from "@/server/access";
import { currentSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const origin = requestOrigin(request);
  const query = new URL(request.url).searchParams;
  const session = await currentSession();
  if (!session) return Response.redirect(new URL("/login", origin));
  if (authorize(session.role, "connectors")) return Response.redirect(new URL("/agents?error=Forbidden", origin));
  try {
    const done = await completeGmailSignIn({
      state: query.get("state"),
      code: query.get("code"),
      oauthError: query.get("error"),
      secrets: getSecrets(),
    });
    const store = await getStore();
    const connector = await store.connectors.get(done.connectorId);
    if (connector) {
      await store.connectors.save({
        ...connector,
        kind: "gmail",
        authType: "oauth",
        oauth: done.oauth,
        tools: connector.tools.length > 0 ? connector.tools : GMAIL_TOOLS,
        status: "ok",
        statusMessage: undefined,
        lastSyncAt: new Date(),
      });
    }
    return Response.redirect(new URL("/connectors", origin));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gmail sign-in failed";
    return Response.redirect(new URL(`/connectors?error=${encodeURIComponent(message)}`, origin));
  }
}
