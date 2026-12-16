export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
  engine: string;
}

export interface SearchResponse {
  results: SearchHit[];
  answered: string[];
  failed: { engine: string; reason: string }[];
}

/** Search backend. A paid API implements this and is selected with SEARCH_PROVIDER. */
export interface SearchProvider {
  search(query: string, maxResults: number): Promise<SearchResponse>;
}

export function createSearchProvider(env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch): SearchProvider {
  const name = (env.SEARCH_PROVIDER || "searxng").trim();
  if (name === "searxng") return createSearxngSearch(env.SEARXNG_URL || "http://searxng:8080", fetchImpl);
  throw new Error(`SEARCH_PROVIDER ${name} is not implemented. Use searxng.`);
}

export function createSearxngSearch(baseUrl: string, fetchImpl: typeof fetch = fetch): SearchProvider {
  const base = baseUrl.replace(/\/$/, "");
  return {
    async search(query, maxResults) {
      const url = new URL("/search", `${base}/`);
      url.searchParams.set("q", query);
      url.searchParams.set("format", "json");
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(12_000) });
      if (!response.ok) throw new Error(`SearXNG returned ${response.status}`);
      return parseSearxng(await response.json(), maxResults);
    },
  };
}

export function parseSearxng(body: unknown, maxResults: number): SearchResponse {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const rows = Array.isArray(record.results) ? record.results : [];
  const limit = Math.max(1, Math.min(10, Math.floor(maxResults) || 5));
  const results: SearchHit[] = [];
  for (const row of rows) {
    if (results.length >= limit) break;
    if (!row || typeof row !== "object") continue;
    const item = row as Record<string, unknown>;
    const url = stringField(item.url);
    if (!url) continue;
    results.push({
      title: stringField(item.title) || url,
      url,
      snippet: stringField(item.content) || stringField(item.snippet),
      engine: stringField(item.engine) || "unknown",
    });
  }
  const answered = [...new Set(results.map((hit) => hit.engine).filter((engine) => engine !== "unknown"))];
  const failed: { engine: string; reason: string }[] = [];
  const rawFailed = record.unresponsive_engines;
  if (Array.isArray(rawFailed)) {
    for (const row of rawFailed) {
      if (Array.isArray(row) && row.length > 0) failed.push({ engine: String(row[0]), reason: String(row[1] ?? "failed") });
      else if (typeof row === "string") failed.push({ engine: row, reason: "failed" });
    }
  }
  return { results, answered, failed };
}

function stringField(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
