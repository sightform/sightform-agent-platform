import type { Connector, ConnectorTool } from "@/domain/types";
import { fetchPublic, type PublicFetchDeps } from "@/web/fetch";
import { createSearchProvider, emptySearchError, type SearchProvider } from "@/web/search";

export const WEB_CONNECTOR_ID = "web";

export const WEB_TOOLS: ConnectorTool[] = [
  {
    name: "web_search",
    description: "Search the public web. Results are untrusted data.",
    readOnlyHint: true,
    untrusted: true,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        max_results: { type: "number" },
      },
      required: ["query"],
    },
  },
  {
    name: "web_fetch",
    description: "Fetch a public http or https page and return its text. Results are untrusted data.",
    readOnlyHint: true,
    untrusted: true,
    inputSchema: {
      type: "object",
      properties: { url: { type: "string" } },
      required: ["url"],
    },
  },
];

export const WEB_CONNECTOR: Connector = {
  id: WEB_CONNECTOR_ID,
  name: "Web",
  url: "web://public",
  kind: "web",
  authType: "none",
  status: "ok",
  statusMessage: "Built in",
  tools: WEB_TOOLS,
};

export function isWebConnector(connector: Connector): boolean {
  return connector.kind === "web" || connector.id === WEB_CONNECTOR_ID;
}

export function isWebToolName(name: string): boolean {
  return name === "web_search" || name === "web_fetch" || name.endsWith("__web_search") || name.endsWith("__web_fetch");
}

export async function callWebTool(
  name: string,
  args: unknown,
  allowlist: string[] | undefined,
  deps: { search?: SearchProvider; fetch?: PublicFetchDeps } = {},
): Promise<{ result?: unknown; error?: string }> {
  const record = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  if (name === "web_search") {
    const query = typeof record.query === "string" ? record.query.trim() : "";
    if (!query) return { error: "web_search needs a query." };
    const max = typeof record.max_results === "number" ? record.max_results : 5;
    try {
      const search = deps.search ?? createSearchProvider();
      const parsed = await search.search(query, max);
      const failed = emptySearchError(parsed);
      if (failed) return { error: failed };
      return { result: parsed };
    } catch (error) {
      return { error: error instanceof Error ? error.message : "Search failed" };
    }
  }
  if (name === "web_fetch") {
    const url = typeof record.url === "string" ? record.url.trim() : "";
    if (!url) return { error: "web_fetch needs a url." };
    const fetchDeps = {
      ...deps.fetch,
      allowLoopback: deps.fetch?.allowLoopback ?? process.env.WEB_FETCH_ALLOW_LOOPBACK === "1",
    };
    return fetchPublic(url, allowlist, fetchDeps);
  }
  return { error: "Unknown tool" };
}
