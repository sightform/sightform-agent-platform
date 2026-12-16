import { completeSignIn, requestOrigin } from "@/mcp/oauth";
import { syncAndSave } from "@/server/actions";
import { getSecrets } from "@/server/container";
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
    const done = await completeSignIn({
      state: query.get("state"),
      code: query.get("code"),
      oauthError: query.get("error"),
      secrets: getSecrets(),
    });
    await syncAndSave(done.connectorId);
    return Response.redirect(new URL("/connectors", origin));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Sign-in failed";
    return Response.redirect(new URL(`/connectors?error=${encodeURIComponent(message)}`, origin));
  }
}
