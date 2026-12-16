import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Connector } from "@/domain/types";
import { GMAIL_TOOLS } from "@/gmail/gmail";
import { callWebTool } from "@/web/connector";
import { FETCH_MAX_BYTES } from "@/web/fetch";
import { fetchPublic } from "@/web/fetch";
import { hasPrivateReader, openFetchApprovalReason, openFetchWarning } from "@/web/guard";
import { htmlToText } from "@/web/html";
import { activeEnginesFromConfig, emptySearchError, parseSearxng, readActiveEngines, SEARXNG_INTERNAL_HEADERS } from "@/web/search";
import { WEB_CONNECTOR } from "@/web/connector";

export const ENABLED_SEARCH_ENGINES = [
  "bing",
  "brave",
  "duckduckgo",
  "google",
  "mojeek",
  "qwant",
  "startpage",
  "wikidata",
  "wikipedia",
  "yahoo",
];

const publicLookup = async () => ["93.184.216.34"];

const gmail: Connector = {
  id: "gmail",
  name: "Gmail",
  url: "https://gmail.googleapis.com",
  kind: "gmail",
  status: "ok",
  tools: GMAIL_TOOLS,
};

describe("web fetch guard", () => {
  it("blocks loopback, private, link-local, and internal names", async () => {
    expect((await fetchPublic("http://localhost/secret", [], { lookup: publicLookup })).error).toBe("Blocked loopback address.");
    expect((await fetchPublic("http://127.0.0.1/", [], { lookup: publicLookup })).error).toBe("Blocked loopback address.");
    expect((await fetchPublic("http://10.1.2.3/a", [], { lookup: publicLookup })).error).toBe("Blocked private address.");
    expect((await fetchPublic("http://169.254.169.254/latest", [], { lookup: publicLookup })).error).toBe("Blocked link-local address.");
    expect((await fetchPublic("http://searxng/search", [], { lookup: publicLookup })).error).toBe("Blocked internal hostname.");
    expect((await fetchPublic("http://postgres/", [], { lookup: publicLookup })).error).toBe("Blocked internal hostname.");
    expect((await fetchPublic("https://public.example/", [], { lookup: async () => ["10.9.9.9"] })).error).toBe("Blocked private address.");
  });

  it("blocks a redirect onto a private address and does not request it", async () => {
    let calls = 0;
    const result = await fetchPublic("https://example.com/start", [], {
      lookup: publicLookup,
      fetch: async () => {
        calls += 1;
        return new Response(null, { status: 302, headers: { location: "http://10.0.0.5/secret" } });
      },
    });
    expect(result.error).toBe("Redirect to a private address was blocked.");
    expect(calls).toBe(1);
  });

  it("refuses a host outside the allowlist and allows a listed domain", async () => {
    const refused = await fetchPublic("https://evil.example/board", ["greenhouse.io"], { lookup: publicLookup, fetch: async () => new Response("no") });
    expect(refused.error).toBe("web_fetch refused evil.example. It is not on this agent's domain allowlist.");
    const allowed = await fetchPublic("https://boards.greenhouse.io/acme", ["greenhouse.io"], {
      lookup: publicLookup,
      fetch: async () => new Response("<html><h1>Acme</h1><script>alert(1)</script><p>Board</p></html>", { headers: { "content-type": "text/html" } }),
    });
    expect(allowed.result?.text).toContain("Acme");
    expect(allowed.result?.text).toContain("Board");
    expect(allowed.result?.text).not.toContain("alert");
  });

  it("truncates a page over 1 MB and stops a fetch that exceeds the time cap", async () => {
    const huge = await fetchPublic("https://example.com/big", [], {
      lookup: publicLookup,
      maxBytes: 32,
      fetch: async () => new Response(`${"x".repeat(80)}`, { headers: { "content-type": "text/plain" } }),
    });
    expect(huge.error).toBeUndefined();
    expect(huge.result?.truncated).toBe(true);
    expect(huge.result?.text.length).toBe(32);
    const slow = await fetchPublic("https://example.com/slow", [], {
      lookup: publicLookup,
      timeoutMs: 20,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
        }),
    });
    expect(slow.error).toBe("The fetch timed out.");
  });
});

describe("searxng engines", () => {
  it("enables the intended engines in the Compose settings file", () => {
    const yaml = readFileSync(new URL("../../../../docker/searxng/settings.yml", import.meta.url), "utf8");
    const keep = [...yaml.matchAll(/keep_only:\n((?:\s+-\s+\S+\n)+)/g)].flatMap((match) => [...match[1].matchAll(/-\s+(\S+)/g)].map((item) => item[1]));
    expect(keep.sort()).toEqual(ENABLED_SEARCH_ENGINES);
    for (const name of ENABLED_SEARCH_ENGINES) {
      const block = engineBlock(yaml, name);
      expect(block, name).toMatch(/disabled:\s*false/);
      expect(block, name).toMatch(/inactive:\s*false/);
    }
    expect(engineBlock(yaml, "wikipedia")).toMatch(/"list"/);
    expect(engineBlock(yaml, "wikidata")).toMatch(/"list"/);
    const limiter = readFileSync(new URL("../../../../docker/searxng/limiter.toml", import.meta.url), "utf8");
    expect(limiter).toMatch(/10\.0\.0\.0\/8/);
    expect(limiter).toMatch(/172\.16\.0\.0\/12/);
  });

  it("lists enabled engines from the SearXNG config endpoint", async () => {
    expect(
      activeEnginesFromConfig({
        engines: [
          { name: "brave", enabled: true },
          { name: "google", enabled: false },
          { name: "bing", enabled: true, inactive: true },
          { name: "wikipedia", enabled: true },
        ],
      }),
    ).toEqual(["brave", "wikipedia"]);
    const names = await readActiveEngines("http://searxng:8080", async (input, init) => {
      expect(String(input)).toBe("http://searxng:8080/config");
      expect(new Headers(init?.headers).get("X-Real-IP")).toBe(SEARXNG_INTERNAL_HEADERS["X-Real-IP"]);
      return new Response(JSON.stringify({ engines: ENABLED_SEARCH_ENGINES.map((name) => ({ name, enabled: true })) }));
    });
    expect(names).toEqual(ENABLED_SEARCH_ENGINES);
  });

  it("says which engines failed when none answered", async () => {
    const empty = emptySearchError({ results: [], answered: [], failed: [] });
    expect(empty).toBe("all engines failed: none answered");
    const result = await callWebTool("web_search", { query: "weather" }, [], {
      search: {
        async search() {
          return {
            results: [],
            answered: [],
            failed: [
              { engine: "brave", reason: "suspended" },
              { engine: "duckduckgo", reason: "CAPTCHA" },
            ],
          };
        },
      },
    });
    expect(result.error).toBe("all engines failed: brave (suspended), duckduckgo (CAPTCHA)");
  });
});

function engineBlock(yaml: string, name: string): string {
  const parts = yaml.split(/\n {2}- name: /);
  const block = parts.find((part) => part.startsWith(`${name}\n`) || part.startsWith(name));
  if (!block) throw new Error(`missing engine ${name}`);
  return block.split(/\n {2}- name: /)[0] ?? block;
}

describe("searxng parsing", () => {
  it("keeps hits and names engines that failed", () => {
    const parsed = parseSearxng(
      {
        results: [
          { title: "Acme", url: "https://boards.greenhouse.io/acme", content: "Staff engineer", engine: "google" },
          { title: "Skip", url: "", content: "no url", engine: "bing" },
        ],
        unresponsive_engines: [["bing", "suspended"], ["brave", "timeout"]],
      },
      5,
    );
    expect(parsed.results).toEqual([{ title: "Acme", url: "https://boards.greenhouse.io/acme", snippet: "Staff engineer", engine: "google" }]);
    expect(parsed.answered).toEqual(["google"]);
    expect(parsed.failed).toEqual([
      { engine: "bing", reason: "suspended" },
      { engine: "brave", reason: "timeout" },
    ]);
  });
});

describe("open fetch approval", () => {
  const connectors = [WEB_CONNECTOR, gmail];
  const webOnly = [
    { connectorId: "web", tool: "web_search", mode: "auto" as const },
    { connectorId: "web", tool: "web_fetch", mode: "auto" as const, allowlist: [] as string[] },
  ];
  const openWithGmail = [...webOnly, { connectorId: "gmail", tool: "list_drafts", mode: "auto" as const }];
  const listed = [
    { connectorId: "web", tool: "web_fetch", mode: "auto" as const, allowlist: ["greenhouse.io"] },
    { connectorId: "gmail", tool: "list_drafts", mode: "auto" as const },
  ];

  it("approves an open fetch only after private or tainted context when a private read is granted", () => {
    expect(hasPrivateReader(webOnly, connectors)).toBe(false);
    expect(openFetchWarning(webOnly, connectors)).toBeNull();
    expect(openFetchApprovalReason({ connectorId: "web", tool: "web_fetch", grants: webOnly, connectors, sources: ["Web/web_search"] })).toBeNull();
    expect(openFetchWarning(openWithGmail, connectors)).toMatch(/open web fetch/);
    expect(openFetchApprovalReason({ connectorId: "web", tool: "web_fetch", grants: openWithGmail, connectors, sources: [] })).toBeNull();
    expect(openFetchApprovalReason({ connectorId: "web", tool: "web_fetch", grants: openWithGmail, connectors, sources: ["Gmail/list_drafts"] })).toMatch(/Gmail\/list_drafts/);
    expect(openFetchApprovalReason({ connectorId: "web", tool: "web_fetch", grants: listed, connectors, sources: ["Gmail/list_drafts"] })).toBeNull();
    expect(openFetchWarning(listed, connectors)).toBeNull();
    expect(
      openFetchApprovalReason({
        connectorId: "web",
        tool: "web_fetch",
        grants: [
          { connectorId: "web", tool: "web_fetch", mode: "auto", allowlist: [] },
          { connectorId: "gmail", tool: "create_draft", mode: "approve" },
        ],
        connectors,
        sources: ["Gmail/create_draft"],
      }),
    ).toBeNull();
  });
});

describe("job list fetch", () => {
  it("projects Greenhouse, Lever, and Ashby jobs and keeps a truncated prefix", async () => {
    const greenhouse = await fetchPublic("https://boards-api.greenhouse.io/v1/boards/acme/jobs", [], {
      lookup: publicLookup,
      fetch: async () =>
        new Response(
          JSON.stringify({
            jobs: [
              {
                title: "Staff Engineer",
                absolute_url: "https://boards.greenhouse.io/acme/jobs/1",
                location: { name: "Remote" },
                updated_at: "2026-12-01T00:00:00Z",
                content: "<p>long description</p>",
              },
            ],
          }),
          { headers: { "content-type": "application/json" } },
        ),
    });
    expect(JSON.parse(greenhouse.result?.text ?? "")).toEqual({
      jobs: [{ title: "Staff Engineer", location: "Remote", url: "https://boards.greenhouse.io/acme/jobs/1", date: "2026-12-01T00:00:00Z" }],
      truncated: false,
    });
    const lever = await fetchPublic("https://api.lever.co/v0/postings/acme?mode=json", [], {
      lookup: publicLookup,
      fetch: async () =>
        new Response(JSON.stringify([{ text: "Designer", hostedUrl: "https://jobs.lever.co/acme/abc", categories: { location: "Chicago" }, createdAt: 0 }]), {
          headers: { "content-type": "application/json" },
        }),
    });
    expect(JSON.parse(lever.result?.text ?? "").jobs[0]).toMatchObject({ title: "Designer", location: "Chicago", url: "https://jobs.lever.co/acme/abc" });
    const ashby = await fetchPublic("https://api.ashbyhq.com/posting-api/job-board/acme", [], {
      lookup: publicLookup,
      fetch: async () =>
        new Response(JSON.stringify({ jobs: [{ title: "PM", jobUrl: "https://jobs.ashbyhq.com/acme/pm", location: "NYC", publishedDate: "2026-01-01", descriptionHtml: "x" }] }), {
          headers: { "content-type": "application/json" },
        }),
    });
    expect(JSON.parse(ashby.result?.text ?? "").jobs[0]).toMatchObject({ title: "PM", url: "https://jobs.ashbyhq.com/acme/pm", date: "2026-01-01" });
    const cut = `{"jobs":[{"title":"First","absolute_url":"https://boards.greenhouse.io/acme/jobs/1","location":{"name":"Remote"},"updated_at":"2026-12-01"},{"title":"Second","absolute_url":"https://boards.greenhouse.io/acme/jobs/2","content":"${"y".repeat(80)}`;
    const partial = await fetchPublic("https://boards-api.greenhouse.io/v1/boards/acme/jobs", [], {
      lookup: publicLookup,
      atsMaxBytes: 180,
      fetch: async () => new Response(cut, { headers: { "content-type": "application/json" } }),
    });
    expect(partial.result?.truncated).toBe(true);
    const jobs = JSON.parse(partial.result?.text ?? "").jobs as { title: string }[];
    expect(jobs.some((job) => job.title === "First")).toBe(true);
    expect(partial.result?.text.length).toBeLessThan(FETCH_MAX_BYTES);
  });
});

describe("large ashby board", () => {
  it("compacts a 2.7 MB board and salvages complete jobs from a cut body", async () => {
    const description = "d".repeat(42_000);
    const jobs = Array.from({ length: 63 }, (_, index) => ({
      title: `Role ${index}`,
      jobUrl: `https://jobs.ashbyhq.com/ashby/${index}`,
      location: "Remote",
      publishedDate: "2026-12-01",
      descriptionHtml: description,
    }));
    const body = JSON.stringify({ jobs });
    expect(body.length).toBeGreaterThan(2_600_000);
    expect(body.length).toBeLessThan(8 * 1024 * 1024);
    const fetched = await fetchPublic("https://api.ashbyhq.com/posting-api/job-board/ashby", [], {
      lookup: publicLookup,
      fetch: async () => new Response(body, { headers: { "content-type": "application/json" } }),
    });
    const parsed = JSON.parse(fetched.result?.text ?? "") as { jobs: { title: string; url: string }[]; truncated: boolean };
    expect(parsed.jobs).toHaveLength(63);
    expect(parsed.jobs[0]).toMatchObject({ title: "Role 0", url: "https://jobs.ashbyhq.com/ashby/0", location: "Remote", date: "2026-12-01" });
    expect(parsed.truncated).toBe(false);
    expect(fetched.result?.text.includes(description.slice(0, 80))).toBe(false);
    expect((fetched.result?.text.length ?? 0) < 20_000).toBe(true);
    const cut = await fetchPublic("https://api.ashbyhq.com/posting-api/job-board/ashby", [], {
      lookup: publicLookup,
      atsMaxBytes: 1_000_000,
      fetch: async () => new Response(body, { headers: { "content-type": "application/json" } }),
    });
    const partial = JSON.parse(cut.result?.text ?? "") as { jobs: { title: string; url: string }[]; truncated: boolean };
    expect(partial.truncated).toBe(true);
    expect(partial.jobs.length).toBeGreaterThan(0);
    expect(partial.jobs.length).toBeLessThan(63);
    expect(partial.jobs[0]?.url).toMatch(/^https:\/\/jobs.ashbyhq.com\/ashby\//);
    expect(cut.result?.text.includes(description.slice(0, 80))).toBe(false);
  });
});

describe("html", () => {
  it("turns tags into text", () => {
    expect(htmlToText("<p>Hello &amp; co</p>")).toBe("Hello & co");
  });
});
