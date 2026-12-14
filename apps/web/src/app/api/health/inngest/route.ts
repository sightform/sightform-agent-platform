import { expectedInngestServeUrl, readRegisteredAppUrls, registrationMatches } from "@/server/sync-inngest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The URL Inngest has stored for this app. Compose must show http://web:3000/api/inngest. */
export async function GET() {
  if ((process.env.RUN_ENGINE ?? "inline") !== "inngest") {
    return Response.json({ ok: true, engine: "inline", expectedUrl: null, registeredUrls: [] });
  }
  const expectedUrl = expectedInngestServeUrl(process.env);
  try {
    const registeredUrls = await readRegisteredAppUrls(process.env);
    const ok = registrationMatches(expectedUrl, registeredUrls);
    return Response.json({ ok, engine: "inngest", expectedUrl, registeredUrls }, { status: ok ? 200 : 503 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Inngest app query failed";
    return Response.json({ ok: false, engine: "inngest", expectedUrl, registeredUrls: [], error: message }, { status: 503 });
  }
}
