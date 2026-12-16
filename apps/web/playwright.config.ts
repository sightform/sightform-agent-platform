import { defineConfig, devices } from "@playwright/test";

const port = 3100;
const externalBase = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: externalBase || `http://127.0.0.1:${port}`,
    colorScheme: "light",
    trace: "retain-on-failure",
  },
  webServer: externalBase
    ? undefined
    : {
        command: `rm -rf .data/e2e && pnpm exec next start --hostname 127.0.0.1 --port ${port}`,
        url: `http://127.0.0.1:${port}/login`,
        timeout: 120_000,
        reuseExistingServer: false,
        env: {
          PORT: String(port),
          DATABASE_URL: "pglite:.data/e2e",
          MODEL_PROVIDER: "mock",
          MODEL_NAME: "mock-small",
          RUN_ENGINE: "inline",
          AUTH_SECRET: "e2e-secret-must-be-long",
          SEED_OWNER_EMAIL: "owner@sightform.local",
          SEED_OWNER_PASSWORD: "owner-dev-password",
          SEED_VIEWER_EMAIL: "viewer@sightform.local",
          SEED_VIEWER_PASSWORD: "viewer-dev-password",
          MOCK_CONNECTOR_SECRET: "mock-secret-not-real",
          APPROVAL_TIMEOUT_MS: "20000",
          WEBHOOK_SIGNING_SECRET: "webhook-secret-not-real",
          MCP_E2E_TOKEN: "e2e-mcp-token-not-real",
          SEED_JOB_HUNT: "1",
          MOCK_MODEL_DELAY_MS: "600",
          OTEL_LOG_SPANS: "0",
          CRASH_WRITE_FLAG: "/tmp/sf-crash-write",
          OTEL_SDK_DISABLED: "0",
          APP_ORIGIN: `http://127.0.0.1:${port}`,
          GOOGLE_OAUTH_CLIENT_ID: "e2e-google-client",
          GOOGLE_OAUTH_CLIENT_SECRET: "e2e-google-secret-not-real",
          GMAIL_AUTH_URL: "http://127.0.0.1:8876/authorize",
          GMAIL_TOKEN_URL: "http://127.0.0.1:8876/token",
          GMAIL_API_BASE: "http://127.0.0.1:8876",
          GMAIL_REVOKE_URL: "http://127.0.0.1:8876/revoke",
          SEARCH_PROVIDER: "searxng",
          SEARXNG_URL: "http://127.0.0.1:8877",
          WEB_FETCH_FIXTURE_URL: "http://127.0.0.1:8877/jobs/acme",
          WEB_FETCH_ALLOW_LOOPBACK: "1",
        },
      },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
});
