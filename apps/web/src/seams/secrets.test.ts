import { describe, expect, it, vi } from "vitest";
import { createEnvSecretStore, createVaultSecretStore } from "./secrets";

describe("SecretStore env adapter", () => {
  const secrets = createEnvSecretStore({ MODEL_API_KEY: "sk-test-not-real" });

  it("reads a ref without exposing the env name to callers", async () => {
    await expect(secrets.get({ key: "model/api-key" })).resolves.toBe("sk-test-not-real");
    await expect(secrets.exists({ key: "model/api-key" })).resolves.toBe(true);
  });

  it("reports missing refs as unset and refuses unknown refs", async () => {
    const empty = createEnvSecretStore({});
    await expect(empty.exists({ key: "model/api-key" })).resolves.toBe(false);
    await expect(empty.get({ key: "model/api-key" })).rejects.toThrow(/not set/);
    await expect(empty.get({ key: "connector/gmail" })).rejects.toThrow(/Unknown secret ref/);
    const named = createEnvSecretStore({ MCP_TOKEN: "mcp-secret-not-real" });
    await expect(named.get({ key: "MCP_TOKEN" })).resolves.toBe("mcp-secret-not-real");
    await expect(named.exists({ key: "MCP_TOKEN" })).resolves.toBe(true);
    await expect(named.exists({ key: "MCP_MISSING" })).resolves.toBe(false);
  });
});

describe("SecretStore vault adapter", () => {
  it("reads the value field and does not return the vault token", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      Response.json({ data: { data: { value: "sk-from-vault" } } }),
    );
    const secrets = createVaultSecretStore({ VAULT_ADDR: "http://vault:8200", VAULT_TOKEN: "vault-token-not-real" }, fetchImpl);
    await expect(secrets.get({ key: "model/api-key" })).resolves.toBe("sk-from-vault");
    expect(fetchImpl).toHaveBeenCalledWith("http://vault:8200/v1/secret/data/model/api-key", {
      headers: { "X-Vault-Token": "vault-token-not-real" },
    });
    await expect(secrets.get({ key: "model/api-key" })).resolves.not.toBe("vault-token-not-real");
  });
});
