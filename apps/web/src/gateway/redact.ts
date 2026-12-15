const MIN_SECRET_LENGTH = 8;

const noted = new Set<string>();

/** Remember a secret so the storage, log, and span boundaries can strip it. */
export function noteSecret(value: string | null | undefined): void {
  if (!value || value.length < MIN_SECRET_LENGTH) return;
  noted.add(value);
  if (value.startsWith("{") || value.startsWith("[")) {
    try {
      const parsed = JSON.parse(value) as Record<string, unknown>;
      if (!parsed || typeof parsed !== "object") return;
      for (const key of ["accessToken", "refreshToken", "clientSecret", "access_token", "refresh_token", "client_secret"]) {
        const field = parsed[key];
        if (typeof field === "string") noteSecret(field);
      }
    } catch {
      // Not JSON. The raw value is already noted.
    }
  }
}

export function listedSecrets(): string[] {
  return [...noted].sort((a, b) => b.length - a.length);
}

export function resetNotedSecrets(): void {
  noted.clear();
}

/** Register process secrets that are not read through the secret store. */
export function noteEnvSecrets(env: Record<string, string | undefined> = process.env): void {
  for (const name of ["AUTH_SECRET", "MODEL_API_KEY", "MOCK_CONNECTOR_SECRET", "WEBHOOK_SIGNING_SECRET"]) {
    noteSecret(env[name]);
  }
}

export function redactText(text: string, secrets: readonly string[] = listedSecrets()): string {
  let out = text;
  for (const secret of secrets) {
    if (secret.length < MIN_SECRET_LENGTH || !out.includes(secret)) continue;
    out = out.split(secret).join("[redacted]");
  }
  return out;
}

/** One redaction pass for any JSON-shaped value. */
export function redactValue<T>(value: T, secrets: readonly string[] = listedSecrets()): T {
  const usable = secrets.filter((secret) => secret.length >= MIN_SECRET_LENGTH);
  if (usable.length === 0) return value;
  let json: string;
  try {
    json = JSON.stringify(value);
  } catch {
    return value;
  }
  if (!json) return value;
  const cleaned = redactText(json, usable);
  if (cleaned === json) return value;
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    return value;
  }
}

let consoleInstalled = false;

/** Wrap console so server logs cannot print a known secret. */
export function installRedactingConsole(): void {
  if (consoleInstalled) return;
  consoleInstalled = true;
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      original(...args.map((arg) => (typeof arg === "string" ? redactText(arg) : redactValue(arg))));
    };
  }
}
