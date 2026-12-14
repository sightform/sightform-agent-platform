import type { SecretRef } from "@/domain/types";

/**
 * Seam 4. The rest of the app only ever holds a SecretRef.
 * Values are read here, at call time, by ModelProvider (and later the MCP gateway).
 */
export interface SecretStore {
  id: string;
  get: (ref: SecretRef) => Promise<string>;
  exists: (ref: SecretRef) => Promise<boolean>;
}

/** Env names for each ref. A key that is itself an env var name is read directly. Never log the value. */
const ENV_KEYS: Record<string, string[]> = {
  "model/api-key": ["MODEL_API_KEY"],
  "connector/mock": ["MOCK_CONNECTOR_SECRET"],
  "webhook/signing": ["WEBHOOK_SIGNING_SECRET"],
};

export function isEnvVarName(key: string): boolean {
  return /^[A-Z][A-Z0-9_]*$/.test(key);
}

function envNames(key: string): string[] {
  if (ENV_KEYS[key]) return ENV_KEYS[key];
  if (isEnvVarName(key)) return [key];
  return [];
}

export function createSecretStore(env: Record<string, string | undefined> = process.env, fetchImpl: typeof fetch = fetch): SecretStore {
  if ((env.SECRET_STORE ?? "env") === "vault") return createVaultSecretStore(env, fetchImpl);
  return createEnvSecretStore(env);
}

/** Vault KV v2. The secret value lives at `secret/data/<ref>` in the field `value`. */
export function createVaultSecretStore(env: Record<string, string | undefined>, fetchImpl: typeof fetch = fetch): SecretStore {
  const addr = (env.VAULT_ADDR || "http://127.0.0.1:8200").replace(/\/$/, "");
  const token = env.VAULT_TOKEN || "";
  return {
    id: "vault",
    async get(ref) {
      const response = await fetchImpl(`${addr}/v1/secret/data/${ref.key}`, { headers: { "X-Vault-Token": token } });
      if (!response.ok) throw new Error(`Secret "${ref.key}" is not set`);
      const body = (await response.json()) as { data?: { data?: { value?: unknown } } };
      const value = body.data?.data?.value;
      if (typeof value !== "string" || !value) throw new Error(`Secret "${ref.key}" is not set`);
      return value;
    },
    async exists(ref) {
      try {
        await this.get(ref);
        return true;
      } catch {
        return false;
      }
    },
  };
}

export function createEnvSecretStore(env: Record<string, string | undefined> = process.env): SecretStore {
  return {
    id: "env",
    async get(ref) {
      const names = envNames(ref.key);
      if (names.length === 0) throw new Error(`Unknown secret ref "${ref.key}"`);
      for (const name of names) {
        const value = env[name];
        if (value) return value;
      }
      throw new Error(`Secret "${ref.key}" is not set`);
    },
    async exists(ref) {
      return envNames(ref.key).some((name) => Boolean(env[name]));
    },
  };
}
