import { describe, expect, it, vi } from "vitest";
import { appUrlsFromGraphql, expectedInngestServeUrl, registrationMatches, syncInngestApp } from "./sync-inngest";

const serveEnv = {
  RUN_ENGINE: "inngest",
  PORT: "3000",
  INNGEST_BASE_URL: "http://inngest:8288",
  INNGEST_SERVE_HOST: "http://web:3000",
};

describe("Inngest startup sync", () => {
  it("does nothing unless the run engine is Inngest", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(syncInngestApp({ RUN_ENGINE: "inline", PORT: "3000" }, fetchImpl)).resolves.toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("builds the URL Inngest must store from INNGEST_SERVE_HOST", () => {
    expect(expectedInngestServeUrl(serveEnv)).toBe("http://web:3000/api/inngest");
    expect(expectedInngestServeUrl({})).toBeNull();
    expect(appUrlsFromGraphql({ data: { apps: [{ url: "http://web:3000/api/inngest" }, { url: null }] } })).toEqual([
      "http://web:3000/api/inngest",
    ]);
    expect(registrationMatches("http://web:3000/api/inngest", ["http://localhost:3000/api/inngest"])).toBe(false);
  });

  it("refuses a sync that registered localhost", async () => {
    const errors: unknown[][] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args) => {
      errors.push(args);
    });
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/inngest")) return new Response("ok", { status: 200 });
      return Response.json({ data: { apps: [{ url: "http://localhost:3000/api/inngest" }] } });
    });
    await expect(syncInngestApp(serveEnv, fetchImpl)).resolves.toBe(false);
    expect(errors.some((args) => String(args[0]).includes("http://web:3000/api/inngest"))).toBe(true);
    spy.mockRestore();
  });

  it("accepts a sync when Inngest holds http://web:3000/api/inngest", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/inngest")) return new Response("ok", { status: 200 });
      return Response.json({ data: { apps: [{ url: "http://web:3000/api/inngest" }] } });
    });
    await expect(syncInngestApp(serveEnv, fetchImpl)).resolves.toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith("http://127.0.0.1:3000/api/inngest", { method: "PUT" });
  });
});
