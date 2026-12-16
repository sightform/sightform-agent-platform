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

/** Headers this image's botdetection expects even when the caller is on the Compose network. */
export const SEARXNG_INTERNAL_HEADERS = {
  Accept: "application/json",
  "X-Real-IP": "127.0.0.1",
  "X-Forwarded-For": "127.0.0.1",
};

export function createSearxngSearch(baseUrl: string, fetchImpl: typeof fetch = fetch): SearchProvider {
  const base = baseUrl.replace(/\/$/, "");
  return {
    async search(query, maxResults) {
      await noteActiveEngines(base, fetchImpl);
      const url = new URL("/search", `${base}/`);
      url.searchParams.set("q", query);
      url.searchParams.set("format", "json");
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(12_000), headers: SEARXNG_INTERNAL_HEADERS });
      if (!response.ok) throw new Error(`SearXNG returned ${response.status}`);
      return parseSearxng(await response.json(), maxResults);
    },
  };
}

export function emptySearchError(parsed: SearchResponse): string | null {
  if (parsed.results.length > 0) return null;
  const detail = parsed.failed.length > 0 ? parsed.failed.map((item) => `${item.engine} (${item.reason})`).join(", ") : "none answered";
  return `all engines failed: ${detail}`;
}

export interface ConfigEngine {
  name: string;
  enabled?: boolean;
  inactive?: boolean;
}

/** Engines the /config endpoint reports as loaded and turned on. */
export function activeEnginesFromConfig(body: unknown): string[] {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const rows = Array.isArray(record.engines) ? record.engines : [];
  const names: string[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const engine = row as ConfigEngine;
    if (typeof engine.name !== "string" || !engine.name) continue;
    if (engine.inactive === true || engine.enabled === false) continue;
    names.push(engine.name);
  }
  return [...new Set(names)].sort();
}

let notedEngines = false;
let warnedEngines = false;

/** One success line per process, from SearXNG /config. A down instance does not throw. */
export async function noteActiveEngines(baseUrl: string, fetchImpl: typeof fetch = fetch): Promise<string[] | null> {
  if (notedEngines) return null;
  try {
    const names = await readActiveEngines(baseUrl, fetchImpl);
    notedEngines = true;
    console.info(JSON.stringify({ level: "info", msg: "SearXNG engines", engines: names.join(", ") }));
    return names;
  } catch (error) {
    if (!warnedEngines) {
      warnedEngines = true;
      const message = error instanceof Error ? error.message : "SearXNG config was not read";
      console.info(JSON.stringify({ level: "error", msg: "SearXNG config was not read", error: message }));
    }
    return null;
  }
}

export async function readActiveEngines(baseUrl: string, fetchImpl: typeof fetch = fetch): Promise<string[]> {
  const response = await fetchImpl(new URL("/config", baseUrl.replace(/\/$/, "") + "/"), {
    signal: AbortSignal.timeout(3_000),
    headers: SEARXNG_INTERNAL_HEADERS,
  });
  if (!response.ok) throw new Error(`SearXNG config returned ${response.status}`);
  return activeEnginesFromConfig(await response.json());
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
