import { canWrite } from "@/domain/types";
import { beginGmailSignIn, isGmailConnector } from "@/gmail/gmail";
import { requestOrigin } from "@/mcp/oauth";
import { getSecrets, getStore } from "@/server/container";
import { currentSession } from "@/server/session";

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
  if (!connector || !isGmailConnector(connector)) {
    return Response.redirect(new URL("/connectors?error=That%20connector%20is%20not%20Gmail", origin));
  }
  try {
    const url = await beginGmailSignIn({ connector, origin, secrets: getSecrets() });
    return Response.redirect(url);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gmail sign-in could not start";
    return Response.redirect(new URL(`/connectors?error=${encodeURIComponent(message)}`, origin));
  }
}
