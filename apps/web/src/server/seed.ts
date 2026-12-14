import { MOCK_CONNECTOR } from "@/mcp/mock-server";
import { LLAMACPP_PLACEHOLDER_MODEL } from "@/seams/model";
import type { Store } from "@/seams/store";

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a non-negative number`);
  return value;
}

/** Insert the single org row and the owner the first time the database is empty. */
export async function seed(store: Store): Promise<void> {
  if (!(await store.org.get())) {
    await store.org.save({
      name: process.env.SEED_ORG_NAME || "Sightform",
      dailyCapUsd: num("SEED_DAILY_CAP_USD", 25),
      defaultRunCapUsd: num("SEED_DEFAULT_RUN_CAP_USD", 1),
      traceRetentionDays: Math.round(num("SEED_TRACE_RETENTION_DAYS", 14)),
      paused: false,
    });
  }
  const email = process.env.SEED_OWNER_EMAIL || "owner@sightform.local";
  if (!(await store.connectors.get(MOCK_CONNECTOR.id))) {
    await store.connectors.save({ ...MOCK_CONNECTOR, lastSyncAt: new Date() });
  }
  if (!(await store.users.findByEmail(email))) {
    await store.users.create({
      email,
      role: "owner",
      password: process.env.SEED_OWNER_PASSWORD || "owner-dev-password",
    });
  }
  if (process.env.SEED_JOB_HUNT === "1") await seedJobHunt(store);
}

/** Model stored on agents created at boot. llamacpp resolves `local` from /v1/models at call time. */
function seededModel(): { provider: string; model: string } {
  const provider = process.env.MODEL_PROVIDER?.trim() || "llamacpp";
  if (provider === "llamacpp") return { provider, model: process.env.LLAMACPP_MODEL?.trim() || LLAMACPP_PLACEHOLDER_MODEL };
  if (provider === "mock") return { provider, model: process.env.MODEL_NAME?.trim() || "mock-small" };
  if (provider === "gemini") return { provider, model: process.env.MODEL_NAME?.trim() || "gemini-2.5-flash" };
  return { provider, model: process.env.MODEL_NAME?.trim() || "gpt-4o-mini" };
}

/** Sample showcase agents. Real MCP servers replace the mock grants later. */
export async function seedJobHunt(store: Store): Promise<void> {
  const names = new Set((await store.agents.list()).map((agent) => agent.name));
  const limits = { maxSteps: 8, maxUsdPerRun: 1, maxUsdPerDay: 25 };
  const model = seededModel();
  const specs = [
    {
      name: "Job scout",
      instructions: "Search for new postings and summarize the ones that fit. Do not contact anyone.",
      tools: [{ connectorId: "mock", tool: "lookup_note" }],
      triggers: [{ kind: "schedule" as const, cron: "0 7 * * *", tz: "UTC", input: "Search for new postings." }],
    },
    {
      name: "Resume tailor",
      instructions: "Read the resume notes and draft a tailored resume. Do not send it.",
      tools: [{ connectorId: "mock", tool: "lookup_note" }],
      triggers: [{ kind: "manual" as const }],
    },
    {
      name: "Outreach drafter",
      instructions: "Draft a short note. Sending requires approval.",
      tools: [{ connectorId: "mock", tool: "send_note" }],
      triggers: [{ kind: "manual" as const }],
    },
  ];
  for (const spec of specs) {
    if (names.has(spec.name)) continue;
    await store.agents.create({ ...spec, model, limits, status: "active" });
  }
}
