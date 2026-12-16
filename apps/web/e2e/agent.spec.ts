import { createHmac } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { startGmailFixture } from "../src/gmail/fixture";
import { startWebFixture } from "../src/web/fixture";
import { startOAuthFixture } from "../src/mcp/oauth-fixture";
import { startMcpFixture } from "../src/mcp/test-server";

const artifactsDir = process.env.E2E_ARTIFACTS_DIR || "/opt/cursor/artifacts";
const baseURL = process.env.E2E_BASE_URL || "http://127.0.0.1:3100";

mkdirSync(artifactsDir, { recursive: true });
mkdirSync("/tmp/sf-video", { recursive: true });

test.describe.configure({ mode: "serial" });

function named(label: string, browserName: string): string {
  return `${label} ${browserName} ${Date.now().toString(36)}`;
}

async function viaRail(page: Page, name: "Agents" | "Runs" | "Approvals" | "Settings") {
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
}

test("login, use the rail, create an agent, run it, and sign out", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/login");
  await page.getByLabel("Email").fill("owner@sightform.local");
  await page.getByLabel("Password").fill("owner-dev-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Agents", exact: true })).toBeVisible();

  await viaRail(page, "Runs");
  await viaRail(page, "Settings");
  if (browserName === "chromium") {
    await page.screenshot({ path: `${artifactsDir}/settings-1440.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${artifactsDir}/settings-390.png`, fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  await viaRail(page, "Agents");

  if (browserName === "chromium") {
    await page.screenshot({ path: `${artifactsDir}/agents-1440.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${artifactsDir}/agents-390.png`, fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  const health = await page.request.get("/api/health");
  expect(health.ok()).toBeTruthy();
  const body = (await health.json()) as { traceId: string };
  expect(body.traceId).toMatch(/[1-9a-f]/i);
  const modelHealth = await page.request.get("/api/health/model");
  expect(modelHealth.ok()).toBeTruthy();
  const modelBody = (await modelHealth.json()) as { ok: boolean; provider: string };
  expect(modelBody).toMatchObject({ ok: true, provider: "mock" });
  const registered = await page.request.get("/api/health/inngest");
  expect(registered.ok()).toBeTruthy();
  const registration = (await registered.json()) as { engine: string; registeredUrls?: string[] };
  if (registration.engine === "inngest") {
    expect(registration.registeredUrls).toContain("http://web:3000/api/inngest");
  }

  await page.getByRole("link", { name: "New agent" }).first().click();
  const invoiceName = named("Invoice chaser", browserName);
  await page.getByLabel("Name").fill(invoiceName);
  await page.getByLabel("Instructions").fill("Summarize the task in one sentence. Do not call tools.");
  await page.getByLabel("Model").selectOption({ index: 0 });
  await page.getByRole("button", { name: "Activate" }).click();
  await expect(page.getByRole("heading", { name: invoiceName })).toBeVisible();
  await expect(page.getByLabel("Trigger")).toBeVisible();
  await expect(page.getByLabel("Model").locator("option", { hasText: "mock/" })).toHaveCount(1);
  await expect(page.getByText(/of \$/)).toBeVisible();
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByRole("listitem").getByText("Draft ready")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /llm/ }).first().click();
  const inspector = page.getByRole("complementary", { name: "Step inspector" });
  await expect(inspector).toBeVisible();
  await expect(inspector.getByText(/Trace id/)).toBeVisible();
  await expect(inspector.getByText("Retries")).toBeVisible();
  await expect(page.getByText("120 in").first()).toBeVisible();
  await expect(page.getByText("$0.0013").first()).toBeVisible();

  if (browserName === "chromium") {
    await page.screenshot({ path: `${artifactsDir}/run-1440.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${artifactsDir}/run-390.png`, fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  await page.getByRole("button", { name: /Account/ }).click();
  await expect(page.getByText("owner@sightform.local")).toBeVisible();
  await expect(page.getByText("owner", { exact: true })).toBeVisible();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("record create and run", async ({ browser, browserName }) => {
  test.skip(browserName !== "chromium", "one recording");
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 1440, height: 900 },
    colorScheme: "light",
    recordVideo: { dir: "/tmp/sf-video", size: { width: 1440, height: 900 } },
  });
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill("owner@sightform.local");
  await page.getByLabel("Password").fill("owner-dev-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "New agent" }).first().click();
  await page.getByLabel("Name").fill(named("Recorded agent", "chromium"));
  await page.getByLabel("Instructions").fill("Reply with a short status.");
  await page.getByLabel("Model").selectOption({ index: 0 });
  await page.getByRole("button", { name: "Activate" }).click();
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByRole("listitem").getByText("Draft ready")).toBeVisible({ timeout: 20_000 });
  const video = page.video();
  await context.close();
  await video?.saveAs(`${artifactsDir}/create-and-run.webm`);
});

test("a granted tool runs, an ungranted tool is denied, and send waits for approval", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/login");
  await page.getByLabel("Email").fill("owner@sightform.local");
  await page.getByLabel("Password").fill("owner-dev-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await viaRail(page, "Agents");
  await page.getByRole("link", { name: "New agent" }).first().click();
  const noteName = named("Note runner", browserName);
  await page.getByLabel("Name").fill(noteName);
  await page.getByLabel("Instructions").fill("Use the granted tools, then write the status.");
  await page.getByLabel("lookup_note mode").selectOption("mock/lookup_note:auto");
  await page.getByLabel("send_note mode").selectOption("mock/send_note:approve");
  await page.getByRole("button", { name: "Activate" }).click();
  await expect(page.getByRole("heading", { name: noteName })).toBeVisible();
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByText("Mock note")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Not granted")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve" })).toBeVisible();

  if (browserName === "chromium") {
    await page.screenshot({ path: `${artifactsDir}/approval-1440.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${artifactsDir}/approval-390.png`, fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText('"sent":true')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("listitem").getByText("Draft ready")).toBeVisible({ timeout: 20_000 });
});

async function signIn(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/login");
  await page.getByLabel("Email").fill("owner@sightform.local");
  await page.getByLabel("Password").fill("owner-dev-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Agents", exact: true })).toBeVisible();
}

async function startGrantedSend(page: Page, name: string) {
  await page.getByRole("link", { name: "New agent" }).first().click();
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Instructions").fill("Use the granted send tool.");
  await page.getByLabel("send_note mode").selectOption("mock/send_note:approve");
  await page.getByRole("button", { name: "Activate" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByRole("button", { name: "Approve" })).toBeVisible({ timeout: 20_000 });
}

test("the inbox shows a waiting approval and continues after approve", async ({ page, browserName }) => {
  await signIn(page);
  const inboxName = named("Inbox", browserName);
  await startGrantedSend(page, inboxName);
  await viaRail(page, "Approvals");
  const card = page.locator("article").filter({ hasText: `${inboxName} wants to call send_note` });
  await expect(card).toBeVisible();
  await expect(card.getByText("ops@example.com")).toBeVisible();

  if (browserName === "chromium") {
    await page.screenshot({ path: `${artifactsDir}/inbox-1440.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${artifactsDir}/inbox-390.png`, fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  await card.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText(`${inboxName} · send_note · approved`)).toBeVisible();
  await page.locator("article").filter({ hasText: inboxName }).getByRole("link", { name: "Open run" }).click();
  await expect(page.getByText('"sent":true')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("listitem").getByText("Draft ready")).toBeVisible({ timeout: 20_000 });
});

test("reject denies the run", async ({ page, browserName }) => {
  await signIn(page);
  await startGrantedSend(page, named("Reject", browserName));
  await page.getByRole("button", { name: "Reject" }).click();
  await expect(page.getByRole("listitem").getByText("Rejected.")).toBeVisible({ timeout: 20_000 });
});

test("an approval that nobody answers is denied", async ({ page, browserName }) => {
  test.setTimeout(90_000);
  await signIn(page);
  await startGrantedSend(page, named("Timeout", browserName));
  await expect(page.getByRole("listitem").getByText("Approval timed out and was denied.")).toBeVisible({ timeout: 45_000 });
});

test("a schedule fires once and a signed webhook starts a run", async ({ page, browserName }) => {
  const scoutName = named("Scout", browserName);
  const hookName = named("Hook", browserName);
  try {
    await signIn(page);
    await page.getByRole("link", { name: "New agent" }).first().click();
    await page.getByLabel("Name").fill(scoutName);
    await page.getByLabel("Instructions").fill("Look overnight.");
    await page.getByLabel("Trigger").selectOption("schedule");
    await page.getByLabel("Cron").fill("* * * * *");
    await page.getByLabel("Timezone").fill("UTC");
    await page.getByLabel("Schedule input").fill("Morning sweep.");
    if (browserName === "chromium") {
      await page.screenshot({ path: `${artifactsDir}/triggers-1440.png`, fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: `${artifactsDir}/triggers-390.png`, fullPage: true });
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    await page.getByRole("button", { name: "Activate" }).click();
    await expect(page.getByRole("heading", { name: scoutName })).toBeVisible();
    await expect(page.getByText("* * * * * · UTC")).toBeVisible();
    const tick = await page.request.post("/api/schedules/tick");
    expect(tick.ok()).toBeTruthy();
    await page.reload();
    await expect(page.getByRole("link", { name: /queued|running|succeeded/ }).first()).toBeVisible({ timeout: 20_000 });

    await page.goto("/agents");
    await page.getByRole("link", { name: "New agent" }).first().click();
    await page.getByLabel("Name").fill(hookName);
    await page.getByLabel("Instructions").fill("Read the hook.");
    await page.getByLabel("Trigger").selectOption("webhook");
    await page.getByRole("button", { name: "Activate" }).click();
    await expect(page.getByText(/POST \/api\/hooks\//)).toBeVisible();
    const hookPath = (await page.getByText(/POST \/api\/hooks\//).textContent())?.replace("POST ", "") ?? "";
    const body = "New posting";
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", "webhook-secret-not-real").update(`${timestamp}.${body}`).digest("hex");
    const hooked = await page.request.post(hookPath, {
      data: body,
      headers: { "x-sightform-timestamp": timestamp, "x-sightform-signature": signature, "content-type": "text/plain" },
    });
    expect(hooked.ok()).toBeTruthy();
    const replay = await page.request.post(hookPath, {
      data: body,
      headers: { "x-sightform-timestamp": timestamp, "x-sightform-signature": signature, "content-type": "text/plain" },
    });
    expect(replay.status()).toBe(409);
    await page.reload();
    await expect(page.getByRole("link", { name: /queued|running|succeeded/ }).first()).toBeVisible({ timeout: 20_000 });
  } finally {
    await page.goto("/agents");
    const scout = page.getByRole("link", { name: scoutName });
    if ((await scout.count()) > 0) {
      await scout.first().click();
      await page.getByLabel("Agent name").fill(scoutName);
      await page.getByRole("button", { name: "Delete" }).click();
      await expect(page.getByRole("heading", { name: "Agents", exact: true })).toBeVisible();
    }
  }
});

test("the job-hunt agents are installed", async ({ page, browserName }) => {
  await signIn(page);
  await expect(page.getByRole("link", { name: "Job scout" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Resume tailor" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Outreach drafter" }).first()).toBeVisible();
  if (browserName === "chromium") {
    await page.screenshot({ path: `${artifactsDir}/job-hunt-1440.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${artifactsDir}/job-hunt-390.png`, fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });
  }
});

test("pause and delete an agent", async ({ page, browserName }) => {
  await signIn(page);
  await page.getByRole("link", { name: "New agent" }).first().click();
  const toggleName = named("Toggle", browserName);
  await page.getByLabel("Name").fill(toggleName);
  await page.getByLabel("Instructions").fill("Can be paused.");
  await page.getByRole("button", { name: "Activate" }).click();
  await expect(page.getByRole("heading", { name: toggleName })).toBeVisible();
  if (browserName === "chromium") {
    await page.screenshot({ path: `${artifactsDir}/agent-1440.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${artifactsDir}/agent-390.png`, fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByRole("button", { name: "Enable" })).toBeVisible();
  await page.getByRole("button", { name: "Enable" }).click();
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await page.getByLabel("Agent name").fill(toggleName);
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("heading", { name: "Agents", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: toggleName })).toHaveCount(0);
});

test("pause-all blocks a new run", async ({ page, browserName }) => {
  await signIn(page);
  await viaRail(page, "Settings");
  await expect(page.getByRole("button", { name: "Pause all" })).toBeVisible();
  if (browserName === "chromium") {
    await page.screenshot({ path: `${artifactsDir}/pause-all-1440.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${artifactsDir}/pause-all-390.png`, fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  await page.getByRole("button", { name: "Pause all" }).click();
  await expect(page.getByText("All runs are paused. New runs will not start.")).toBeVisible();
  await viaRail(page, "Agents");
  await page.getByRole("link", { name: "New agent" }).first().click();
  await page.getByLabel("Name").fill(named("Paused", browserName));
  await page.getByLabel("Instructions").fill("Do not start.");
  await page.getByRole("button", { name: "Activate" }).click();
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByText("All runs are paused.")).toBeVisible();
  await viaRail(page, "Settings");
  await page.getByRole("button", { name: "Resume runs" }).click();
  await expect(page.getByRole("button", { name: "Pause all" })).toBeVisible();
});

test("add a streamable HTTP connector and sync its tools", async ({ page }) => {
  const fixture = await startMcpFixture("e2e-mcp-token-not-real");
  try {
    await signIn(page);
    await page.getByRole("link", { name: "Connectors", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Connectors", exact: true })).toBeVisible();
    await page.getByLabel("Name").fill("Jobs fixture");
    await page.getByLabel("URL").fill(fixture.url);
    await page.getByLabel("Auth env var").fill("MCP_E2E_TOKEN");
    await page.getByRole("button", { name: "Add connector" }).click();
    await expect(page.getByText("search_jobs")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("hint: read-only").first()).toBeVisible();
    await expect(page.getByText("hint: destructive").first()).toBeVisible();
  } finally {
    await fixture.close();
  }
});

test("a draft test stays on the agent page", async ({ page, browserName }) => {
  await signIn(page);
  const agentName = named("Draft test", browserName);
  await page.getByRole("link", { name: "New agent" }).first().click();
  await page.getByLabel("Name").fill(agentName);
  await page.getByLabel("Instructions").fill("Summarize the task in one sentence. Do not call tools.");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("button", { name: "Test draft" })).toBeVisible();
  await page.getByRole("button", { name: "Test draft" }).click();
  await expect(page).toHaveURL(/\/agents\/.+\?test=/);
  await expect(page.getByRole("listitem").getByText("Draft ready")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("link", { name: "Runs", exact: true }).click();
  await page.getByRole("link", { name: agentName }).click();
  await expect(page.getByText(/· Test ·/)).toBeVisible();
});

test("long model output stays folded until it is opened", async ({ page, browserName }) => {
  await signIn(page);
  await page.getByRole("link", { name: "New agent" }).first().click();
  await page.getByLabel("Name").fill(named("Long output", browserName));
  await page.getByLabel("Instructions").fill("Answer in one short paragraph.");
  await page.getByRole("button", { name: "Activate" }).click();
  await page.locator("form").filter({ has: page.getByRole("button", { name: "Run", exact: true }) }).getByLabel("Input").fill("e2e-long-output");
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByRole("button", { name: "Show full output" }).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("wiki line 50")).toHaveCount(0);
  await page.getByRole("button", { name: "Show full output" }).first().click();
  await expect(page.getByText("wiki line 50")).toBeVisible();
});

test("an oauth connector signs in against a local authorization server", async ({ page }) => {
  const fixture = await startOAuthFixture();
  try {
    await signIn(page);
    await page.getByRole("link", { name: "Connectors", exact: true }).click();
    await page.getByLabel("Name").fill("OAuth wiki");
    await page.getByLabel("URL").fill(fixture.mcpUrl);
    await page.getByLabel("Auth", { exact: true }).selectOption("oauth");
    await page.getByRole("button", { name: "Add connector" }).click();
    const card = page.locator("li").filter({ hasText: "OAuth wiki" });
    await expect(card.getByText("Needs sign-in", { exact: true })).toBeVisible();
    await card.getByRole("link", { name: "Sign in" }).click();
    await expect(card.getByText("Connected", { exact: true })).toBeVisible({ timeout: 20_000 });
    await card.getByRole("button", { name: /OAuth wiki/ }).click();
    await expect(card.getByText("read_wiki_contents")).toBeVisible();
    await card.getByRole("button", { name: "Disconnect" }).click();
    await expect(card.getByText("Needs sign-in", { exact: true })).toBeVisible();
  } finally {
    await fixture.close();
  }
});

test("a Gmail connector saves an approved draft and does not send", async ({ page, browserName }) => {
  const fixture = await startGmailFixture(8876);
  try {
    await signIn(page);
    await page.getByRole("link", { name: "Connectors", exact: true }).click();
    await page.getByLabel("Name").fill("Gmail");
    await page.getByLabel("Auth", { exact: true }).selectOption("gmail");
    await page.getByRole("button", { name: "Add connector" }).click();
    const card = page.locator("li").filter({ hasText: "Gmail" });
    await expect(card.getByText("Needs sign-in", { exact: true })).toBeVisible();
    await card.getByRole("link", { name: "Sign in" }).click();
    await expect(card.getByText("Connected", { exact: true })).toBeVisible({ timeout: 20_000 });
    await card.getByRole("button", { name: /Gmail/ }).click();
    await expect(card.getByText("ada@example.com")).toBeVisible();
    await expect(card.getByText("create_draft")).toBeVisible();
    await page.getByRole("link", { name: "Agents", exact: true }).click();
    await page.getByRole("link", { name: "New agent" }).first().click();
    const agentName = named("Gmail draft", browserName);
    await page.getByLabel("Name").fill(agentName);
    await page.getByLabel("Instructions").fill("Save one draft, then stop.");
    await page.getByLabel("create_draft mode").selectOption({ label: "Approve" });
    await page.getByRole("button", { name: "Activate" }).click();
    await page.getByRole("button", { name: "Run" }).click();
    await expect(page.getByText("To: ada@example.com")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Subject: Intro")).toBeVisible();
    await expect(page.getByText("Body: Hello from Sightform")).toBeVisible();
    await page.getByRole("button", { name: "Approve" }).click();
    await expect(page.getByText("draft-e2e-1")).toBeVisible({ timeout: 20_000 });
  } finally {
    await fixture.close();
  }
});

test("connectors stay collapsed until opened and the effect select stays readable", async ({ page }) => {
  const fixture = await startMcpFixture("e2e-mcp-token-not-real");
  try {
    await signIn(page);
    await page.evaluate(() => sessionStorage.removeItem("sf-connector-panels"));
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole("link", { name: "Connectors", exact: true }).click();
    await page.getByLabel("Name").fill("Anahana length");
    await page.getByLabel("URL").fill(fixture.url);
    await page.getByLabel("Auth env var").fill("MCP_E2E_TOKEN");
    await page.getByRole("button", { name: "Add connector" }).click();
    await expect(page.getByText("read_article")).toBeVisible({ timeout: 20_000 });
    await page.goto("/connectors");
    const card = page.locator("li").filter({ hasText: "Anahana length" });
    const toggle = card.getByRole("button", { name: /Anahana length/ });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(card.getByText("read_article")).toHaveCount(0);
    await page.screenshot({ path: `${artifactsDir}/connectors-collapsed-1280.png`, fullPage: true });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(card.getByText("read_article")).toBeVisible();
    const table = card.locator("table.sf-tools");
    const layout = await table.evaluate((node) => {
      const row = node.querySelector("tbody tr");
      const cells = row ? [...row.children] : [];
      const widths = cells.map((cell) => (cell as HTMLElement).getBoundingClientRect().width);
      const selects = [...node.querySelectorAll("select")].map((element) => ({
        fits: element.scrollWidth <= element.clientWidth,
        width: element.getBoundingClientRect().width,
      }));
      const hints = [...node.querySelectorAll("td.sf-hints")].map((element) => element.scrollWidth <= element.clientWidth);
      return { widths, selects, hints };
    });
    expect(layout.selects.length).toBeGreaterThan(0);
    expect(layout.hints.length).toBeGreaterThan(0);
    expect(layout.selects.every((item) => item.fits)).toBe(true);
    expect(Math.max(...layout.selects.map((item) => item.width))).toBeLessThanOrEqual(150);
    expect(layout.hints.every(Boolean)).toBe(true);
    expect(layout.widths[0]).toBeGreaterThan(Math.max(...layout.widths.slice(1)));
    await table.screenshot({ path: `${artifactsDir}/connectors-anahana-tools-1280.png` });
    await page.screenshot({ path: `${artifactsDir}/connectors-expanded-1280.png`, fullPage: true });
    await page.setViewportSize({ width: 900, height: 900 });
    await page.screenshot({ path: `${artifactsDir}/connectors-expanded-900.png`, fullPage: true });
  } finally {
    await fixture.close();
  }
});

test("ops is visible to the owner and blocked for a viewer", async ({ page, browserName }) => {
  await signIn(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("link", { name: "Ops", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Ops", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "7 days" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "30 days" })).toBeVisible();
  await expect(page.getByText("Failure rate").first()).toBeVisible();
  await expect(page.getByText("mock · Reachable")).toBeVisible();
  if (browserName === "chromium") {
    await page.screenshot({ path: `${artifactsDir}/ops-1280.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${artifactsDir}/ops-390.png`, fullPage: true });
  }
  await page.getByRole("button", { name: /Account/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.getByLabel("Email").fill("viewer@sightform.local");
  await page.getByLabel("Password").fill("viewer-dev-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.goto("/ops");
  await expect(page).toHaveURL(/\/agents/);
  await expect(page.getByText("Ops is limited to the owner")).toBeVisible();
  await expect(page.getByRole("link", { name: "Ops", exact: true })).toHaveCount(0);
});

test("an interrupted Gmail draft is outcome unknown and is not sent twice", async ({ page }) => {
  const fixture = await startGmailFixture(8876);
  try {
    await signIn(page);
    await page.getByRole("link", { name: "Connectors", exact: true }).click();
    await page.getByLabel("Name").fill("Crash mail");
    await page.getByLabel("Auth", { exact: true }).selectOption("gmail");
    await page.getByRole("button", { name: "Add connector" }).click();
    const card = page.locator("li").filter({ hasText: "Crash mail" });
    await card.getByRole("link", { name: "Sign in" }).click();
    await expect(card.getByText("Connected", { exact: true })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("link", { name: "Agents", exact: true }).click();
    await page.getByRole("link", { name: "New agent" }).first().click();
    await page.getByLabel("Name").fill("Crash drafter");
    await page.getByLabel("Instructions").fill("Save one draft.");
    const draftModes = page.getByLabel("create_draft mode");
    for (let index = 0; index < (await draftModes.count()); index += 1) {
      await draftModes.nth(index).selectOption({ label: "Approve" });
    }
    await page.getByRole("button", { name: "Activate" }).click();
    writeFileSync("/tmp/sf-crash-write", "1");
    await page.getByRole("button", { name: "Run" }).click();
    await expect(page.getByRole("button", { name: "Approve" })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "Approve" }).click();
    await expect(page.getByText("in progress")).toBeVisible({ timeout: 20_000 });
    const id = page.url().match(/runs\/([^/?]+)/)?.[1] ?? "";
    const replay = await page.request.post(`/api/runs/${id}/replay`);
    expect(replay.ok()).toBeTruthy();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Outcome unknown" })).toBeVisible();
    await expect(page.getByText("outcome unknown").first()).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({ path: `${artifactsDir}/outcome-unknown-1280.png`, fullPage: true });
  } finally {
    await fixture.close();
  }
});

test("an owner invites an approver who approves a tainted Gmail draft", async ({ page }) => {
  test.setTimeout(90_000);
  const fixture = await startGmailFixture(8876);
  const email = "approver-e2e@sightform.test";
  try {
    await signIn(page);
    await page.getByRole("link", { name: "Connectors", exact: true }).click();
    await page.getByLabel("Name").fill("Approver mail");
    await page.getByLabel("Auth", { exact: true }).selectOption("gmail");
    await page.getByRole("button", { name: "Add connector" }).click();
    const card = page.locator("li").filter({ hasText: "Approver mail" });
    await card.getByRole("link", { name: "Sign in" }).click();
    await expect(card.getByText("Connected", { exact: true })).toBeVisible({ timeout: 20_000 });

    await page.getByRole("link", { name: "Agents", exact: true }).click();
    await page.getByRole("link", { name: "New agent" }).first().click();
    await page.getByLabel("Name").fill("Approver draft");
    await page.getByLabel("Instructions").fill("Save one draft.");
    await page.getByLabel("Trigger").selectOption("webhook");
    const draftModes = page.getByLabel("create_draft mode");
    for (let index = 0; index < (await draftModes.count()); index += 1) {
      await draftModes.nth(index).selectOption({ label: "Approve" });
    }
    await page.getByRole("button", { name: "Activate" }).click();
    const hookPath = (await page.getByText(/POST \/api\/hooks\//).textContent())?.replace("POST ", "").trim() ?? "";

    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByLabel("Invite email").fill(email);
    await page.getByLabel("Invite role").selectOption("approver");
    await page.getByRole("button", { name: "Invite" }).click();
    const password = await page.getByLabel("One-time password").innerText();
    expect(password.length).toBeGreaterThan(8);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({ path: `${artifactsDir}/members-1280.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${artifactsDir}/members-390.png`, fullPage: true });
    await page.setViewportSize({ width: 1280, height: 900 });

    const body = "Outside note";
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", "webhook-secret-not-real").update(`${timestamp}.${body}`).digest("hex");
    const hooked = await page.request.post(hookPath, {
      data: body,
      headers: { "x-sightform-timestamp": timestamp, "x-sightform-signature": signature, "content-type": "text/plain" },
    });
    expect(hooked.ok()).toBeTruthy();

    await page.getByRole("button", { name: /Account/ }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    const waiting = page.locator("article").filter({ hasText: "Approver draft" }).filter({ hasText: "create_draft" });
    await expect
      .poll(async () => {
        await page.goto("/approvals");
        return waiting.getByText(/Taint:/).count();
      })
      .toBeGreaterThan(0);
    await waiting.getByRole("button", { name: "Approve" }).click();
    await expect(page.getByText(`Approver ${email}`)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("link", { name: "Settings", exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Ops", exact: true })).toHaveCount(0);
  } finally {
    await fixture.close();
  }
});

test("job scout searches and fetches, and an open fetch after Gmail waits", async ({ page, browserName }) => {
  test.setTimeout(90_000);
  const web = await startWebFixture(8877);
  const gmail = await startGmailFixture(8876);
  try {
    await signIn(page);
    await page.getByRole("link", { name: "Job scout" }).first().click();
    await expect(page.getByLabel("Fetch domain allowlist")).toHaveValue("");
    if (browserName === "chromium") {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.screenshot({ path: `${artifactsDir}/job-scout-allowlist-1280.png`, fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: `${artifactsDir}/job-scout-allowlist-390.png`, fullPage: true });
      await page.setViewportSize({ width: 1280, height: 900 });
    }
    await page.locator("form").filter({ has: page.getByRole("button", { name: "Test draft" }) }).getByLabel("Input").fill("Staff engineer, TypeScript");
    await page.getByRole("button", { name: "Test draft" }).click();
    await expect(page.getByRole("button", { name: /web_search/ })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: /web_fetch/ })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: /web_search/ }).click();
    await expect(page.getByRole("complementary", { name: "Step inspector" })).toContainText("Acme Staff Engineer");
    await page.getByRole("button", { name: /web_fetch/ }).click();
    await expect(page.getByRole("complementary", { name: "Step inspector" })).toContainText("Greenhouse board");
    if (browserName === "chromium") {
      await page.screenshot({ path: `${artifactsDir}/job-scout-steps-1280.png`, fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: `${artifactsDir}/job-scout-steps-390.png`, fullPage: true });
      await page.setViewportSize({ width: 1280, height: 900 });
    }

    await page.goto("/connectors");
    await page.getByLabel("Name").fill("Open fetch mail");
    await page.getByLabel("Auth", { exact: true }).selectOption("gmail");
    await page.getByRole("button", { name: "Add connector" }).click();
    const card = page.locator("li").filter({ hasText: "Open fetch mail" });
    await card.getByRole("link", { name: "Sign in" }).click();
    await expect(card.getByText("Connected", { exact: true })).toBeVisible({ timeout: 20_000 });
    await page.goto("/agents");
    await page.getByRole("link", { name: "New agent" }).first().click();
    await page.getByLabel("Name").fill("Open fetch");
    await page.getByLabel("Instructions").fill("Read drafts, then fetch a page.");
    const draftLists = page.getByLabel("list_drafts mode");
    for (let index = 0; index < (await draftLists.count()); index += 1) {
      await draftLists.nth(index).selectOption({ label: "Auto" });
    }
    await page.getByLabel("web_fetch mode").selectOption({ label: "Auto" });
    await page.getByRole("button", { name: "Activate" }).click();
    await expect(page.getByText(/open web fetch/)).toBeVisible();
    await page.getByRole("button", { name: "Test draft" }).click();
    await expect(page.getByText(/Exfiltration: an open web_fetch after .*list_drafts/)).toBeVisible({ timeout: 20_000 });
  } finally {
    await web.close();
    await gmail.close();
  }
});

test("an owner can change the daily cap", async ({ page }) => {
  await signIn(page);
  await viaRail(page, "Settings");
  await page.getByLabel("Daily cap").fill("40");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await expect(page.getByText("$40.00").first()).toBeVisible();
  await expect(page.getByText(/dailyCapUsd:/)).toBeVisible();
});
