import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createEnvSecretStore } from "@/seams/secrets";
import { startGmailFixture } from "./fixture";
import { tokenSecretKey } from "@/mcp/oauth";
import { beginGmailSignIn, callGmailTool, completeGmailSignIn, encodeRawMessage, GMAIL_COMPOSE_SCOPE, rfc2822Draft } from "./gmail";
import type { Connector } from "@/domain/types";

describe("Gmail drafts", () => {
  it("does not call a send endpoint", () => {
    const source = readFileSync(new URL("./gmail.ts", import.meta.url), "utf8");
    expect(source.includes("users.drafts.send")).toBe(false);
    expect(source.includes("users.messages.send")).toBe(false);
    expect(source.includes("/drafts/send")).toBe(false);
    expect(source.includes("/messages/send")).toBe(false);
  });

  it("encodes an RFC 2822 draft as base64url", () => {
    const raw = encodeRawMessage(rfc2822Draft({ to: "ada@example.com", cc: "bob@example.com", subject: "Hello", body: "Draft body" }));
    const text = Buffer.from(raw, "base64url").toString("utf8");
    expect(text).toContain("To: ada@example.com");
    expect(text).toContain("Cc: bob@example.com");
    expect(text).toContain("Subject: Hello");
    expect(text).toContain("Draft body");
    expect(text).not.toMatch(/[\r\n]Bcc:/);
    const injected = rfc2822Draft({ to: "ada@example.com", subject: "Hello\r\nBcc: eve@example.com", body: "ok" });
    expect(injected.split("\r\n").some((line) => line.startsWith("Bcc:"))).toBe(false);
    expect(injected).toContain("Subject: Hello Bcc: eve@example.com");
  });

  it("exchanges a code, refreshes, and saves a draft", async () => {
    const fixture = await startGmailFixture();
    try {
      const env = {
        GOOGLE_OAUTH_CLIENT_ID: "test-client",
        GOOGLE_OAUTH_CLIENT_SECRET: "test-secret-not-real",
        GMAIL_AUTH_URL: `${fixture.origin}/authorize`,
        GMAIL_TOKEN_URL: `${fixture.origin}/token`,
        GMAIL_API_BASE: fixture.origin,
        GMAIL_REVOKE_URL: `${fixture.origin}/revoke`,
      };
      const secrets = createEnvSecretStore({});
      const connector: Connector = {
        id: "gmail",
        name: "Gmail",
        url: "https://gmail.googleapis.com",
        kind: "gmail",
        authType: "oauth",
        tools: [],
        status: "needs_signin",
      };
      const url = await beginGmailSignIn({ connector, origin: "http://127.0.0.1:3000", secrets, env });
      expect(url).toContain(encodeURIComponent(GMAIL_COMPOSE_SCOPE));
      expect(url).toContain("code_challenge_method=S256");
      const started = await fetch(url, { redirect: "manual" });
      const back = new URL(started.headers.get("location") || "http://127.0.0.1/");
      const done = await completeGmailSignIn({
        state: back.searchParams.get("state"),
        code: back.searchParams.get("code"),
        oauthError: null,
        secrets,
        env,
      });
      expect(done.accountEmail).toBe("ada@example.com");
      const stored = JSON.parse(await secrets.get({ key: tokenSecretKey("gmail") })) as { refreshToken?: string };
      expect(typeof stored.refreshToken).toBe("string");
      expect((stored.refreshToken ?? "").length).toBeGreaterThan(8);
      const created = await callGmailTool({
        connector,
        secrets,
        name: "create_draft",
        args: { to: "ada@example.com", subject: "Hello", body: "Draft body", cc: "bob@example.com" },
        env,
      });
      expect(created.result).toEqual({ draftId: "draft-e2e-1" });
      const decoded = Buffer.from(fixture.capturedRaw || "", "base64url").toString("utf8");
      expect(decoded).toContain("To: ada@example.com");
      expect(decoded).toContain("Subject: Hello");
      expect(decoded).toContain("Draft body");
      const again = await callGmailTool({ connector, secrets, name: "list_drafts", args: {}, env });
      expect(again.result).toEqual({ drafts: ["draft-e2e-1"] });
    } finally {
      await fixture.close();
    }
  });
});
