import { describe, expect, it } from "vitest";
import type { Connector } from "@/domain/types";
import { GMAIL_TOOLS } from "@/gmail/gmail";
import { fetchPublic } from "@/web/fetch";
import { hasPrivateReader, openFetchApprovalReason, openFetchWarning } from "@/web/guard";
import { htmlToText } from "@/web/html";
import { parseSearxng } from "@/web/search";
import { WEB_CONNECTOR } from "@/web/connector";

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

  it("stops a page over 1 MB and a fetch that exceeds the time cap", async () => {
    const huge = await fetchPublic("https://example.com/big", [], {
      lookup: publicLookup,
      fetch: async () => new Response("x", { headers: { "content-length": "2000000", "content-type": "text/plain" } }),
    });
    expect(huge.error).toBe("The page is larger than 1 MB.");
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

describe("html", () => {
  it("turns tags into text", () => {
    expect(htmlToText("<p>Hello &amp; co</p>")).toBe("Hello & co");
  });
});
