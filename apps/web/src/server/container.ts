import { createLocalAuth, createOidcAuth, authSecret, type AuthProvider } from "@/seams/auth";
import { createRunEngine, type RunEngine } from "@/seams/engine";
import { createModelProvider, type ModelProvider } from "@/seams/model";
import { createDurableSecretStore, createSecretStore, type SecretStore } from "@/seams/secrets";
import type { Store } from "@/seams/store";
import { createPostgresStore } from "@/db/postgres-store";
import { seed } from "@/server/seed";

interface Slot {
  store?: Promise<Store>;
  auth?: AuthProvider;
  models?: ModelProvider;
  engine?: RunEngine;
  secrets?: SecretStore;
}

const globalSlot = globalThis as typeof globalThis & { __sightform?: Slot };

function slot(): Slot {
  globalSlot.__sightform ??= {};
  return globalSlot.__sightform;
}

export function databaseUrl(): string {
  return process.env.DATABASE_URL || "pglite:.data/sightform";
}

export async function getStore(): Promise<Store> {
  const box = slot();
  box.store ??= openStore();
  return box.store;
}

async function openStore(): Promise<Store> {
  const opened = await createPostgresStore(databaseUrl());
  await seed(opened.store);
  return opened.store;
}

export function getSecrets(): SecretStore {
  const box = slot();
  if (box.secrets) return box.secrets;
  const inner = createSecretStore();
  if (inner.id === "vault") {
    box.secrets = inner;
    return inner;
  }
  box.secrets = createDurableSecretStore(
    inner,
    {
      read: async (key) => (await getStore()).secretBlobs.get(key),
      write: async (key, ciphertext) => (await getStore()).secretBlobs.set(key, ciphertext),
      remove: async (key) => (await getStore()).secretBlobs.delete(key),
    },
    authSecret(),
  );
  return box.secrets;
}

export function getModels(): ModelProvider {
  const box = slot();
  box.models ??= createModelProvider(getSecrets());
  return box.models;
}

export function getAuth(): AuthProvider {
  const box = slot();
  box.auth ??= createAuth();
  return box.auth;
}

function createAuth(): AuthProvider {
  if (process.env.AUTH_PROVIDER === "oidc") {
    const issuer = process.env.OIDC_ISSUER || "";
    const clientId = process.env.OIDC_CLIENT_ID || "";
    const clientSecret = process.env.OIDC_CLIENT_SECRET || "";
    if (!issuer || !clientId || !clientSecret) {
      throw new Error("OIDC_ISSUER, OIDC_CLIENT_ID, and OIDC_CLIENT_SECRET are required when AUTH_PROVIDER=oidc");
    }
    return createOidcAuth({ getStore, secret: authSecret(), issuer, clientId, clientSecret, appUrl: process.env.APP_URL });
  }
  return createLocalAuth({ getStore, secret: authSecret() });
}

export function getEngine(): RunEngine {
  const box = slot();
  box.engine ??= createRunEngine();
  return box.engine;
}
