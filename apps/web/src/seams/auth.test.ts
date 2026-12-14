import { describe, expect, it, vi } from "vitest";
import { createMemoryStore } from "@/db/memory-store";
import { createLocalAuth, createOidcAuth, readSessionToken, signSession } from "./auth";

describe("AuthProvider local", () => {
  it("signs a session, rejects a bad password, and drops a tampered cookie", async () => {
    const store = createMemoryStore();
    await store.users.create({ email: "Owner@Sightform.local", role: "owner", password: "owner-dev-password" });
    const auth = createLocalAuth({ getStore: async () => store, secret: "test-secret-test-secret" });

    const bad = await auth.handler(
      new Request("http://local/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "owner@sightform.local", password: "nope" }),
      }),
    );
    expect(bad.status).toBe(401);

    const ok = await auth.handler(
      new Request("http://local/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "owner@sightform.local", password: "owner-dev-password" }),
      }),
    );
    expect(ok.status).toBe(200);
    const setCookie = ok.headers.get("set-cookie") ?? "";
    const pair = setCookie.split(";")[0] ?? "";
    const session = await auth.getSession(new Request("http://local/api/auth/session", { headers: { cookie: pair } }));
    expect(session).toMatchObject({ email: "owner@sightform.local", role: "owner" });

    const tampered = pair.slice(0, -4) + "xxxx";
    expect(await auth.getSession(new Request("http://local", { headers: { cookie: tampered } }))).toBeNull();

    const token = signSession("user-1", "test-secret-test-secret", 1_000);
    expect(readSessionToken(token, "test-secret-test-secret", 1_000 + 8 * 24 * 60 * 60 * 1000)).toBeNull();
    expect(readSessionToken(token, "other-secret-other-secret", 1_000)).toBeNull();
  });
});

describe("OIDC auth", () => {
  it("signs in an existing store user from the issuer email and keeps that user's role", async () => {
    const store = createMemoryStore();
    await store.users.create({ email: "owner@sightform.local", role: "owner", password: "owner-dev-password" });
    const secret = "oidc-test-secret-16";
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/token")) return Response.json({ access_token: "access-not-a-session" });
      if (url.endsWith("/userinfo")) return Response.json({ email: "owner@sightform.local" });
      return new Response("missing", { status: 404 });
    });
    const auth = createOidcAuth({
      getStore: async () => store,
      secret,
      issuer: "http://issuer.test",
      clientId: "sightform",
      clientSecret: "client-secret-not-real",
      appUrl: "http://app.test",
      fetchImpl,
    });
    const start = await auth.handler(new Request("http://app.test/api/auth/login"));
    expect(start.headers.get("Location")).toContain("http://issuer.test/authorize");
    const state = /sf_oidc=([^;]+)/.exec(start.headers.get("Set-Cookie") ?? "")?.[1] ?? "";
    const callback = await auth.handler(
      new Request(`http://app.test/api/auth/callback?code=abc&state=${state}`, { headers: { cookie: `sf_oidc=${state}` } }),
    );
    expect(callback.headers.get("Location")).toBe("/agents");
    const sessionCookie = callback.headers.getSetCookie().find((item) => item.startsWith("sf_session=")) ?? "";
    const token = decodeURIComponent(sessionCookie.split(";")[0]?.slice("sf_session=".length) ?? "");
    const user = await store.users.get(readSessionToken(token, secret) ?? "");
    expect(user?.role).toBe("owner");
    expect(user?.email).toBe("owner@sightform.local");
  });
});
