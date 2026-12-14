/** URL Inngest must store so the engine container can call this app. */
export function expectedInngestServeUrl(env: Record<string, string | undefined>): string | null {
  const host = env.INNGEST_SERVE_HOST?.trim().replace(/\/$/, "");
  if (!host) return null;
  const path = (env.INNGEST_SERVE_PATH || "/api/inngest").trim();
  return `${host}${path.startsWith("/") ? path : `/${path}`}`;
}

export function appUrlsFromGraphql(body: unknown): string[] {
  const apps = (body as { data?: { apps?: Array<{ url?: string | null }> } } | null)?.data?.apps;
  if (!Array.isArray(apps)) return [];
  return apps.flatMap((app) => (typeof app?.url === "string" && app.url ? [app.url] : []));
}

export function registrationMatches(expected: string | null, urls: readonly string[]): boolean {
  return Boolean(expected) && urls.includes(expected as string);
}

/** Read the app URLs the Inngest server actually stored. */
export async function readRegisteredAppUrls(
  env: Record<string, string | undefined>,
  fetchImpl: typeof fetch = fetch,
): Promise<string[]> {
  const base = (env.INNGEST_BASE_URL || "http://localhost:8288").replace(/\/$/, "");
  const response = await fetchImpl(`${base}/v0/gql`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: "{ apps { url } }" }),
  });
  if (!response.ok) throw new Error(`Inngest app query failed: ${response.status}`);
  return appUrlsFromGraphql(await response.json());
}

/**
 * PUT the local serve route so the SDK registers with Inngest.
 * INNGEST_SERVE_HOST is what the SDK sends as the app URL. Without it the
 * URL is localhost, which the Inngest container cannot dial.
 */
export async function syncInngestApp(
  env: Record<string, string | undefined>,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  if (env.RUN_ENGINE !== "inngest") return false;
  const port = env.PORT || "3000";
  const put = await fetchImpl(`http://127.0.0.1:${port}/api/inngest`, { method: "PUT" });
  if (!put.ok) {
    console.error(`Inngest sync PUT failed: HTTP ${put.status}`);
    return false;
  }
  const expected = expectedInngestServeUrl(env);
  if (!expected) {
    console.error(
      "Inngest sync refused: INNGEST_SERVE_HOST is unset, so the registered URL is localhost and the Inngest container cannot reach it. Set INNGEST_SERVE_HOST=http://web:3000 in Compose.",
    );
    return false;
  }
  let registered: string[] = [];
  try {
    registered = await readRegisteredAppUrls(env, fetchImpl);
  } catch (error) {
    console.error("Inngest sync could not read the URL the engine stored.", error);
    return false;
  }
  if (!registrationMatches(expected, registered)) {
    console.error(
      `Inngest sync refused: engine holds ${registered.join(", ") || "no app URL"}, which it cannot use. Expected ${expected}.`,
    );
    return false;
  }
  return true;
}

export function syncInngestInBackground(env: Record<string, string | undefined> = process.env): void {
  if (env.RUN_ENGINE !== "inngest") return;
  void (async () => {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      try {
        if (await syncInngestApp(env)) return;
      } catch (error) {
        console.error("Inngest sync failed.", error);
      }
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    console.error("Inngest sync gave up. schedule-tick and agent-run will connection-refuse until the registered URL is reachable from Inngest.");
  })();
}
