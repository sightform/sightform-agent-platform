"use server";

import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { agentDailyCapMessage, dailyCapMessage, dailyCapReached } from "@/domain/cost";
import { DEFAULT_MAX_STEPS, PAUSE_ALL_MESSAGE, type GrantMode, type ModelRef, type Role, type ToolGrant, type Trigger } from "@/domain/types";
import { assertStreamableUrl, mergeSyncedTools, syncStreamableHttp } from "@/mcp/http-client";
import { disconnectGmail, GMAIL_TOOLS, isGmailConnector } from "@/gmail/gmail";
import { clientSecretKey, connectorAuthKind, connectorBearer, disconnectOAuth, isNeedsSignIn, needsSignInMessage } from "@/mcp/oauth";
import { isEnvVarName } from "@/seams/secrets";
import { cronValid } from "@/triggers/schedule";
import { WEBHOOK_SECRET_REF } from "@/triggers/webhook";
import { markUnknownDone, retryUnknownWrite } from "@/runtime/execute";
import { authorize, type Capability } from "@/server/access";
import { changeMemberRole, inviteMember, isRole, removeMember } from "@/server/members";
import { getEngine, getModels, getSecrets, getStore } from "@/server/container";
import { currentSession } from "@/server/session";

function forbid(role: Role, capability: Capability, back: string): void {
  if (!authorize(role, capability)) return;
  const join = back.includes("?") ? "&" : "?";
  redirect(`${back}${join}error=${encodeURIComponent("Forbidden")}`);
}

function parseModel(value: string): ModelRef | null {
  const slash = value.indexOf("/");
  if (slash <= 0 || slash === value.length - 1) return null;
  return { provider: value.slice(0, slash), model: value.slice(slash + 1) };
}

async function allowed(model: ModelRef): Promise<true | string> {
  try {
    if (model.provider === "mock") return true;
    const models = await getModels().listModels();
    if (models.some((item) => item.provider === model.provider && item.model === model.model)) return true;
    return "That model is not available.";
  } catch (error) {
    return error instanceof Error ? error.message : "Model list failed";
  }
}

function parseTrigger(formData: FormData): Trigger | string {
  const kind = String(formData.get("trigger") ?? "manual");
  if (kind === "manual" || kind === "") return { kind: "manual" };
  if (kind === "schedule") {
    const cron = String(formData.get("cron") ?? "").trim();
    const tz = String(formData.get("timezone") ?? "UTC").trim() || "UTC";
    const input = String(formData.get("scheduleInput") ?? "").trim();
    if (!cronValid(cron)) return "Cron must be five fields of stars or numbers.";
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date());
    } catch {
      return "Timezone is not recognized.";
    }
    return { kind: "schedule", cron, tz, input: input || undefined };
  }
  if (kind === "webhook") {
    const windowSec = Number(formData.get("replayWindowSec") ?? 300);
    if (!Number.isFinite(windowSec) || windowSec < 1 || windowSec > 86_400) return "Replay window must be between 1 and 86400 seconds.";
    return { kind: "webhook", secretRef: { key: WEBHOOK_SECRET_REF }, replayWindowSec: Math.round(windowSec) };
  }
  return "Pick a trigger.";
}

function formError(
  name: string,
  instructions: string,
  model: ModelRef | null,
  runCap: number,
  maxSteps: number,
  maxOutput: number | undefined | string,
  concurrency: number | string,
): string | null {
  if (!name || name.length > 80) return "Name is required (80 characters max).";
  if (!instructions || instructions.length > 8000) return "Instructions are required.";
  if (!model) return "Pick a model.";
  if (!Number.isFinite(runCap) || runCap <= 0 || runCap > 100000) return "Run cap must be a positive USD amount.";
  if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 100) return "Max steps must be a whole number from 1 to 100.";
  if (typeof maxOutput === "string") return maxOutput;
  if (typeof concurrency === "string") return concurrency;
  return null;
}

function parseMaxOutput(value: FormDataEntryValue | null): number | undefined | string {
  if (value == null || String(value).trim() === "") return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 16 || parsed > 128000) return "Max output tokens must be a whole number from 16 to 128000.";
  return parsed;
}

function parseSteps(value: FormDataEntryValue | null): number {
  if (value == null || value === "") return DEFAULT_MAX_STEPS;
  return Number(value);
}

function parseConcurrency(value: FormDataEntryValue | null): number | string {
  if (value == null || String(value).trim() === "") return 1;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 8) return "Concurrency must be a whole number from 1 to 8.";
  return parsed;
}

function parseAllowlist(value: string): string[] {
  return [...new Set(value.split(/[\s,]+/).map((item) => item.trim().toLowerCase().replace(/^\.+|\.+$/g, "")).filter(Boolean))];
}

function parseCaps(formData: FormData): Map<string, number> {
  const caps = new Map<string, number>();
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("toolCap:")) continue;
    const raw = String(value).trim();
    if (!raw) continue;
    const cap = Number(raw);
    if (Number.isInteger(cap) && cap >= 1) caps.set(key.slice("toolCap:".length), cap);
  }
  return caps;
}

function parseGrants(formData: FormData): ToolGrant[] {
  const modes = new Set<GrantMode>(["auto", "approve", "deny"]);
  const allowlist = parseAllowlist(String(formData.get("webAllowlist") ?? ""));
  const caps = parseCaps(formData);
  return formData.getAll("grantMode").map(String).flatMap((value) => {
    const colon = value.lastIndexOf(":");
    if (colon <= 0) return [];
    const mode = value.slice(colon + 1);
    const pair = value.slice(0, colon);
    const slash = pair.indexOf("/");
    if (slash <= 0 || slash === pair.length - 1) return [];
    const connectorId = pair.slice(0, slash);
    const tool = pair.slice(slash + 1);
    const grant: ToolGrant = mode === "inherit" ? { connectorId, tool } : { connectorId, tool, mode: mode as GrantMode };
    if (mode !== "inherit" && !modes.has(mode as GrantMode)) return [];
    const maxCalls = caps.get(`${connectorId}/${tool}`);
    if (maxCalls) grant.maxCalls = maxCalls;
    if (connectorId === "web" && tool === "web_fetch") return [{ ...grant, allowlist }];
    return [grant];
  });
}

export async function createAgentAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/login");
  forbid(session.role, "writeAgents", "/agents");
  const name = String(formData.get("name") ?? "").trim();
  const instructions = String(formData.get("instructions") ?? "").trim();
  const model = parseModel(String(formData.get("model") ?? ""));
  const runCap = Number(formData.get("runCapUsd"));
  const maxSteps = parseSteps(formData.get("maxSteps"));
  const maxOutput = parseMaxOutput(formData.get("maxOutputTokens"));
  const concurrency = parseConcurrency(formData.get("concurrency"));
  const trigger = parseTrigger(formData);
  const error = formError(name, instructions, model, runCap, maxSteps, maxOutput, concurrency) ?? (typeof trigger === "string" ? trigger : null);
  const availability = model ? await allowed(model) : "Pick a model.";
  if (error || !model || typeof trigger === "string" || availability !== true) {
    const message = error ?? (typeof availability === "string" ? availability : "That model is not available.");
    redirect(`/agents/new?error=${encodeURIComponent(message)}`);
  }
  const store = await getStore();
  const org = await store.org.get();
  const activate = formData.get("intent") === "activate";
  const agent = await store.agents.create({
    name,
    instructions,
    model,
    status: activate ? "active" : "draft",
    tools: parseGrants(formData),
    triggers: [trigger],
    limits: {
      maxSteps,
      maxUsdPerRun: runCap,
      maxUsdPerDay: org?.dailyCapUsd ?? 25,
      maxOutputTokens: typeof maxOutput === "number" ? maxOutput : undefined,
      concurrency: typeof concurrency === "number" ? concurrency : 1,
    },
  });
  redirect(`/agents/${agent.id}`);
}

export async function updateAgentAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/login");
  forbid(session.role, "writeAgents", "/agents");
  const id = String(formData.get("agentId") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  const instructions = String(formData.get("instructions") ?? "").trim();
  const model = parseModel(String(formData.get("model") ?? ""));
  const runCap = Number(formData.get("runCapUsd"));
  const maxSteps = parseSteps(formData.get("maxSteps"));
  const maxOutput = parseMaxOutput(formData.get("maxOutputTokens"));
  const concurrency = parseConcurrency(formData.get("concurrency"));
  const trigger = parseTrigger(formData);
  const error = formError(name, instructions, model, runCap, maxSteps, maxOutput, concurrency) ?? (typeof trigger === "string" ? trigger : null);
  const availability = model ? await allowed(model) : "Pick a model.";
  if (error || !model || typeof trigger === "string" || availability !== true) {
    const message = error ?? (typeof availability === "string" ? availability : "That model is not available.");
    redirect(`/agents/${id}?error=${encodeURIComponent(message)}`);
  }
  const store = await getStore();
  const current = await store.agents.get(id);
  if (!current) redirect("/agents");
  await store.agents.update(id, {
    name,
    instructions,
    model,
    tools: parseGrants(formData),
    triggers: [trigger],
    limits: {
      ...current.limits,
      maxSteps,
      maxUsdPerRun: runCap,
      maxOutputTokens: typeof maxOutput === "number" ? maxOutput : undefined,
      concurrency: typeof concurrency === "number" ? concurrency : 1,
    },
  });
  if (formData.get("intent") === "activate") await store.agents.activate(id);
  redirect(`/agents/${id}?saved=1`);
}

export async function regenerateWebhookSecretAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/login");
  forbid(session.role, "writeAgents", "/agents");
  const id = String(formData.get("agentId") ?? "");
  const secret = randomBytes(32).toString("hex");
  const secrets = getSecrets();
  await secrets.set({ key: WEBHOOK_SECRET_REF }, secret);
  await secrets.set({ key: `webhook/reveal/${id}` }, secret);
  redirect(`/agents/${id}?revealed=1`);
}

export async function setAgentStatusAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/login");
  forbid(session.role, "writeAgents", "/agents");
  const id = String(formData.get("agentId") ?? "");
  const status = formData.get("status") === "paused" ? "paused" : "active";
  const store = await getStore();
  const current = await store.agents.get(id);
  if (!current) redirect("/agents");
  await store.agents.update(id, { status });
  redirect(`/agents/${id}`);
}

export async function deleteAgentAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/login");
  forbid(session.role, "writeAgents", "/agents");
  const id = String(formData.get("agentId") ?? "");
  const store = await getStore();
  const current = await store.agents.get(id);
  if (!current) redirect("/agents");
  const confirmName = String(formData.get("confirmName") ?? "");
  if (confirmName !== current.name) {
    redirect(`/agents/${id}?error=${encodeURIComponent("Type the agent name to confirm delete.")}`);
  }
  await store.agents.delete(id);
  redirect("/agents");
}

export async function runAgentAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/login");
  forbid(session.role, "writeAgents", "/agents");
  const agentId = String(formData.get("agentId") ?? "");
  const input = String(formData.get("input") ?? "").trim() || "Run this task.";
  const store = await getStore();
  const agent = await store.agents.get(agentId);
  if (!agent) redirect("/agents");
  if (agent.status === "draft" || !agent.publishedVersionId) {
    redirect(`/agents/${agentId}?error=${encodeURIComponent("Activate the agent before running it.")}`);
  }
  if (agent.status === "paused") redirect(`/agents/${agentId}?error=${encodeURIComponent("This agent is paused.")}`);
  const org = await store.org.get();
  if (org?.paused) redirect(`/agents/${agentId}?error=${encodeURIComponent(PAUSE_ALL_MESSAGE)}`);
  const spentToday = await store.runs.spendToday();
  if (org && dailyCapReached(spentToday, org.dailyCapUsd)) {
    redirect(`/agents/${agentId}?error=${encodeURIComponent(dailyCapMessage(spentToday, org.dailyCapUsd))}`);
  }
  const spentAgent = await store.runs.spendToday(agent.id);
  const published = await store.versions.get(agent.publishedVersionId);
  const agentCap = published?.limits.maxUsdPerDay ?? agent.limits.maxUsdPerDay;
  if (dailyCapReached(spentAgent, agentCap)) {
    redirect(`/agents/${agentId}?error=${encodeURIComponent(agentDailyCapMessage(spentAgent, agentCap))}`);
  }
  const run = await store.runs.create({
    agentId: agent.id,
    agentVersion: published?.version ?? agent.version,
    agentVersionId: published?.id ?? agent.publishedVersionId,
    trigger: "manual",
    input,
  });
  await getEngine().enqueue(run.id);
  redirect(`/runs/${run.id}`);
}

export async function testRunAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/login");
  forbid(session.role, "writeAgents", "/agents");
  const agentId = String(formData.get("agentId") ?? "");
  const input = String(formData.get("input") ?? "").trim() || "Run this task.";
  const store = await getStore();
  const agent = await store.agents.get(agentId);
  if (!agent) redirect("/agents");
  const org = await store.org.get();
  if (org?.paused) redirect(`/agents/${agentId}?error=${encodeURIComponent(PAUSE_ALL_MESSAGE)}`);
  const spentToday = await store.runs.spendToday();
  if (org && dailyCapReached(spentToday, org.dailyCapUsd)) {
    redirect(`/agents/${agentId}?error=${encodeURIComponent(dailyCapMessage(spentToday, org.dailyCapUsd))}`);
  }
  const snapshot = await store.agents.snapshotDraft(agent.id);
  const run = await store.runs.create({
    agentId: agent.id,
    agentVersion: snapshot.version,
    agentVersionId: snapshot.id,
    trigger: "manual",
    input,
    isTest: true,
  });
  await getEngine().enqueue(run.id);
  redirect(`/agents/${agent.id}?test=${run.id}`);
}

export async function resolveUnknownAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  const runId = String(formData.get("runId") ?? "");
  if (!session) redirect("/login");
  if (session.role !== "owner") redirect(`/runs/${runId}`);
  const decision = String(formData.get("decision") ?? "");
  const store = await getStore();
  if (decision === "retry") await retryUnknownWrite(store, getSecrets(), runId);
  else await markUnknownDone(store, runId);
  redirect(`/runs/${runId}`);
}

export async function decideApprovalAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/login");
  const runId = String(formData.get("runId") ?? "");
  forbid(session.role, "approve", `/runs/${runId}`);
  const approvalId = String(formData.get("approvalId") ?? "");
  const decision = formData.get("decision") === "rejected" ? "rejected" : "approved";
  const comment = String(formData.get("comment") ?? "").trim();
  const store = await getStore();
  await store.approvals.decide(approvalId, { status: decision, userId: session.userId, comment: comment || undefined });
  await getEngine().signalApproval({ approvalId, runId, status: decision });
  const returnTo = String(formData.get("returnTo") ?? "");
  redirect(returnTo.startsWith("/") && !returnTo.startsWith("//") ? returnTo : `/runs/${runId}`);
}

export async function inviteMemberAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/login");
  forbid(session.role, "members", "/agents");
  const email = String(formData.get("email") ?? "");
  const roleRaw = String(formData.get("role") ?? "");
  if (!isRole(roleRaw)) redirect("/settings?error=Pick%20a%20role");
  const result = await inviteMember(await getStore(), getSecrets(), { email, role: roleRaw });
  if (!result.ok) redirect(`/settings?error=${encodeURIComponent(result.error)}`);
  redirect(`/settings?invited=${encodeURIComponent(result.user.id)}`);
}

export async function changeMemberRoleAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/login");
  forbid(session.role, "members", "/agents");
  const userId = String(formData.get("userId") ?? "");
  const roleRaw = String(formData.get("role") ?? "");
  if (!isRole(roleRaw)) redirect("/settings?error=Pick%20a%20role");
  const result = await changeMemberRole(await getStore(), { userId, role: roleRaw });
  if (!result.ok) redirect(`/settings?error=${encodeURIComponent(result.error)}`);
  redirect("/settings");
}

export async function removeMemberAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/login");
  forbid(session.role, "members", "/agents");
  const result = await removeMember(await getStore(), String(formData.get("userId") ?? ""));
  if (!result.ok) redirect(`/settings?error=${encodeURIComponent(result.error)}`);
  redirect("/settings");
}

export async function setPauseAllAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/login");
  if (session.role !== "owner") redirect("/settings");
  const store = await getStore();
  const org = await store.org.get();
  if (!org) redirect("/settings");
  const paused = formData.get("paused") === "1";
  await store.org.save({ ...org, paused });
  if (paused) {
    const engine = getEngine();
    for (const approval of await store.approvals.pending()) {
      await store.approvals.decide(approval.id, { status: "rejected", userId: session.userId, comment: PAUSE_ALL_MESSAGE });
      await engine.signalApproval({ approvalId: approval.id, runId: approval.runId, status: "rejected" });
    }
  }
  redirect("/settings");
}

export async function saveSettingsAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/login");
  if (session.role !== "owner") redirect("/settings");
  const store = await getStore();
  const current = await store.org.get();
  if (!current) redirect("/settings?error=No%20organization");
  const daily = Number(formData.get("dailyCapUsd"));
  const runCap = Number(formData.get("defaultRunCapUsd"));
  const retention = Number(formData.get("traceRetentionDays"));
  const defaultModel = String(formData.get("defaultModel") ?? "").trim();
  const allowedRaw = String(formData.get("allowedModels") ?? "");
  const otlp = String(formData.get("otlpEndpoint") ?? "").trim();
  if (!Number.isFinite(daily) || daily <= 0 || daily > 100000) redirect("/settings?error=Daily%20cap%20must%20be%20a%20positive%20USD%20amount");
  if (!Number.isFinite(runCap) || runCap <= 0 || runCap > 100000) redirect("/settings?error=Default%20run%20cap%20must%20be%20a%20positive%20USD%20amount");
  if (!Number.isInteger(retention) || retention < 1 || retention > 3650) redirect("/settings?error=Retention%20must%20be%20a%20whole%20number%20of%20days%20from%201%20to%203650");
  if (defaultModel && !defaultModel.includes("/")) redirect("/settings?error=Default%20model%20uses%20provider/model");
  const allowedModels = allowedRaw.split(",").map((item) => item.trim()).filter(Boolean);
  if (allowedModels.some((item) => !item.includes("/") || item.startsWith("/") || item.endsWith("/"))) {
    redirect("/settings?error=Allowed%20models%20use%20provider/model%2C%20separated%20by%20commas");
  }
  if (otlp && !otlp.startsWith("http://") && !otlp.startsWith("https://")) redirect("/settings?error=OTLP%20endpoint%20must%20be%20an%20http%20or%20https%20URL");
  const next = {
    ...current,
    dailyCapUsd: daily,
    defaultRunCapUsd: runCap,
    traceRetentionDays: retention,
    defaultModel: defaultModel || undefined,
    allowedModels,
    otlpEndpoint: otlp || undefined,
  };
  const fields: Array<[string, string, string]> = [
    ["dailyCapUsd", String(current.dailyCapUsd), String(daily)],
    ["defaultRunCapUsd", String(current.defaultRunCapUsd), String(runCap)],
    ["traceRetentionDays", String(current.traceRetentionDays), String(retention)],
    ["defaultModel", current.defaultModel ?? "", defaultModel],
    ["allowedModels", (current.allowedModels ?? []).join(", "), allowedModels.join(", ")],
    ["otlpEndpoint", current.otlpEndpoint ?? "", otlp],
  ];
  await store.org.save(next);
  for (const [field, oldValue, newValue] of fields) {
    if (oldValue !== newValue) await store.settingsChanges.record({ userId: session.userId, field, oldValue, newValue });
  }
  redirect("/settings?saved=1");
}

export async function addConnectorAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/login");
  forbid(session.role, "connectors", "/agents");
  const name = String(formData.get("name") ?? "").trim();
  const url = String(formData.get("url") ?? "").trim();
  const secretName = String(formData.get("secretName") ?? "").trim();
  const authRaw = String(formData.get("authType") ?? "bearer");
  const authType = authRaw === "oauth" || authRaw === "none" || authRaw === "gmail" ? authRaw : "bearer";
  const clientId = String(formData.get("oauthClientId") ?? "").trim();
  const clientSecret = String(formData.get("oauthClientSecret") ?? "").trim();
  const urlError = authType === "gmail" ? null : assertStreamableUrl(url);
  if (!name || name.length > 80) redirect("/connectors?error=Name%20is%20required");
  if (urlError) redirect(`/connectors?error=${encodeURIComponent(urlError)}`);
  if (authType === "bearer" && secretName && !isEnvVarName(secretName)) redirect("/connectors?error=Secret%20must%20be%20an%20env%20var%20name");
  const store = await getStore();
  const id = crypto.randomUUID();
  if (authType === "oauth" && clientSecret) await getSecrets().set({ key: clientSecretKey(id) }, clientSecret);
  const gmail = authType === "gmail";
  const connector = await store.connectors.save({
    id,
    name,
    url: gmail ? "https://gmail.googleapis.com" : url,
    kind: gmail ? "gmail" : "mcp",
    authType: gmail ? "oauth" : authType,
    authSecret: authType === "bearer" && secretName ? { key: secretName } : undefined,
    oauth: authType === "oauth" && clientId ? { clientId } : undefined,
    tools: gmail ? GMAIL_TOOLS : [],
    status: gmail || authType === "oauth" ? "needs_signin" : "error",
    statusMessage: gmail || authType === "oauth" ? needsSignInMessage(name) : "Not synced yet",
  });
  if (!gmail && authType !== "oauth") await syncAndSave(connector.id);
  redirect(`/connectors?added=${encodeURIComponent(id)}`);
}

export async function disconnectConnectorAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/login");
  forbid(session.role, "connectors", "/agents");
  const id = String(formData.get("connectorId") ?? "");
  const store = await getStore();
  const connector = await store.connectors.get(id);
  if (!connector) redirect("/connectors");
  if (isGmailConnector(connector)) await disconnectGmail(connector, getSecrets());
  else await disconnectOAuth(connector, getSecrets());
  await store.connectors.save({
    ...connector,
    oauth: connector.oauth ? { ...connector.oauth, accountEmail: undefined } : undefined,
    status: "needs_signin",
    statusMessage: needsSignInMessage(connector.name),
  });
  redirect("/connectors");
}

export async function syncConnectorAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/login");
  forbid(session.role, "connectors", "/agents");
  const id = String(formData.get("connectorId") ?? "");
  await syncAndSave(id);
  redirect("/connectors");
}

export async function setToolAllowedAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/login");
  forbid(session.role, "connectors", "/agents");
  const id = String(formData.get("connectorId") ?? "");
  const toolName = String(formData.get("tool") ?? "");
  const allowed = formData.get("allowed") === "1";
  const store = await getStore();
  const connector = await store.connectors.get(id);
  if (!connector) redirect("/connectors");
  await store.connectors.save({
    ...connector,
    tools: connector.tools.map((tool) => (tool.name === toolName ? { ...tool, allowed } : tool)),
  });
  redirect("/connectors");
}

export async function setToolEffectAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/login");
  if (session.role !== "owner") redirect("/connectors");
  const id = String(formData.get("connectorId") ?? "");
  const toolName = String(formData.get("tool") ?? "");
  const raw = String(formData.get("effect") ?? "");
  const effectOverride = raw === "read-only" || raw === "write" || raw === "destructive" ? raw : undefined;
  const store = await getStore();
  const connector = await store.connectors.get(id);
  if (!connector) redirect("/connectors");
  await store.connectors.save({
    ...connector,
    tools: connector.tools.map((tool) => (tool.name === toolName ? { ...tool, effectOverride } : tool)),
  });
  redirect("/connectors");
}

export async function syncAndSave(id: string): Promise<void> {
  const store = await getStore();
  const connector = await store.connectors.get(id);
  if (!connector || connector.url === "mock://local" || isGmailConnector(connector) || connector.kind === "web") return;
  const urlError = assertStreamableUrl(connector.url);
  if (urlError) {
    await store.connectors.save({ ...connector, status: "error", statusMessage: urlError });
    return;
  }
  const secrets = getSecrets();
  const oauth = connectorAuthKind(connector) === "oauth";
  let secret: string | null = null;
  if (oauth) {
    secret = await connectorBearer(connector, secrets);
  } else if (connector.authSecret) {
    try {
      secret = await secrets.get(connector.authSecret);
    } catch (error) {
      await store.connectors.save({
        ...connector,
        status: "error",
        statusMessage: error instanceof Error ? error.message : "Secret is not set",
      });
      return;
    }
  }
  const synced = await syncStreamableHttp(connector.url, secret, {
    refresh: oauth ? () => connectorBearer(connector, secrets, { forceRefresh: true }) : undefined,
    signInName: oauth ? connector.name : undefined,
  });
  if (isNeedsSignIn(synced.error)) {
    await store.connectors.save({ ...connector, status: "needs_signin", statusMessage: needsSignInMessage(connector.name), lastSyncAt: new Date() });
    return;
  }
  if (synced.error || !synced.tools) {
    await store.connectors.save({ ...connector, status: "error", statusMessage: synced.error ?? "Sync failed", lastSyncAt: new Date() });
    return;
  }
  const tools = mergeSyncedTools(connector.tools, synced.tools);
  await store.connectors.save({ ...connector, tools, status: "ok", statusMessage: undefined, lastSyncAt: new Date() });
}
