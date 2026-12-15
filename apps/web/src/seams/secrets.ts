import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { SecretRef } from "@/domain/types";
import { noteEnvSecrets, noteSecret } from "@/gateway/redact";

/**
 * Seam 4. The rest of the app only ever holds a SecretRef.
 * Values are read here, at call time, by ModelProvider (and later the MCP gateway).
 */
export interface SecretStore {
  id: string;
  get: (ref: SecretRef) => Promise<string>;
  exists: (ref: SecretRef) => Promise<boolean>;
  /** Store a value. Callers pass a ref, never a log line. */
  set: (ref: SecretRef, value: string) => Promise<void>;
  delete: (ref: SecretRef) => Promise<void>;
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
    async set(ref, value) {
      noteSecret(value);
      const response = await fetchImpl(`${addr}/v1/secret/data/${ref.key}`, {
        method: "POST",
        headers: { "X-Vault-Token": token, "content-type": "application/json" },
        body: JSON.stringify({ data: { value } }),
      });
      if (!response.ok) throw new Error(`Secret "${ref.key}" could not be stored`);
    },
    async delete(ref) {
      await fetchImpl(`${addr}/v1/secret/data/${ref.key}`, { method: "DELETE", headers: { "X-Vault-Token": token } });
    },
    async get(ref) {
      const response = await fetchImpl(`${addr}/v1/secret/data/${ref.key}`, { headers: { "X-Vault-Token": token } });
      if (!response.ok) throw new Error(`Secret "${ref.key}" is not set`);
      const body = (await response.json()) as { data?: { data?: { value?: unknown } } };
      const value = body.data?.data?.value;
      if (typeof value !== "string" || !value) throw new Error(`Secret "${ref.key}" is not set`);
      noteSecret(value);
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
  noteEnvSecrets(env);
  const overlay = new Map<string, string>();
  return {
    id: "env",
    async set(ref, value) {
      noteSecret(value);
      overlay.set(ref.key, value);
    },
    async delete(ref) {
      overlay.delete(ref.key);
    },
    async get(ref) {
      if (overlay.has(ref.key)) {
        const stored = overlay.get(ref.key) ?? "";
        noteSecret(stored);
        return stored;
      }
      const names = envNames(ref.key);
      if (names.length === 0) throw new Error(`Unknown secret ref "${ref.key}"`);
      for (const name of names) {
        const value = env[name];
        if (value) {
          noteSecret(value);
          return value;
        }
      }
      throw new Error(`Secret "${ref.key}" is not set`);
    },
    async exists(ref) {
      if (overlay.has(ref.key)) return true;
      return envNames(ref.key).some((name) => Boolean(env[name]));
    },
  };
}

export interface SecretBlobStore {
  read: (key: string) => Promise<string | null>;
  write: (key: string, ciphertext: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
}

/** Env or vault for named refs. Runtime values such as OAuth tokens are encrypted blobs. */
export function createDurableSecretStore(inner: SecretStore, blobs: SecretBlobStore, keyMaterial: string): SecretStore {
  return {
    id: inner.id,
    async get(ref) {
      const cipher = await blobs.read(ref.key);
      if (cipher) {
        const plain = decryptSecret(cipher, keyMaterial);
        noteSecret(plain);
        return plain;
      }
      return inner.get(ref);
    },
    async exists(ref) {
      if (await blobs.read(ref.key)) return true;
      return inner.exists(ref);
    },
    async set(ref, value) {
      noteSecret(value);
      await blobs.write(ref.key, encryptSecret(value, keyMaterial));
    },
    async delete(ref) {
      await blobs.remove(ref.key);
      await inner.delete(ref);
    },
  };
}

export function encryptSecret(plain: string, keyMaterial: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secretKey(keyMaterial), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${data.toString("base64url")}`;
}

export function decryptSecret(payload: string, keyMaterial: string): string {
  const [iv, tag, data] = payload.split(".");
  if (!iv || !tag || !data) throw new Error("Secret could not be read");
  const decipher = createDecipheriv("aes-256-gcm", secretKey(keyMaterial), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}

function secretKey(keyMaterial: string): Buffer {
  return createHash("sha256").update(keyMaterial).digest();
}
