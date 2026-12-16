import { generateText, jsonSchema, tool, type ModelMessage, type ToolSet } from "ai";
import { trace, type Span, SpanStatusCode } from "@opentelemetry/api";
import { agentDailyCapMessage, budgetDecision, costUsd, dailyCapMessage, dailyCapReached, estimateCallUsd, sumStepCosts } from "@/domain/cost";
import {
  APPROVAL_REJECTED_MESSAGE,
  APPROVAL_TIMEOUT_MESSAGE,
  PAUSE_ALL_MESSAGE,
  type AgentVersion,
  type Connector,
  type ConnectorTool,
  type Run,
  type ToolCall,
  type ToolGrant,
} from "@/domain/types";
import {
  explainApproval,
  effectiveHints,
  forcesApprovalWhenTainted,
  gateTool,
  isExternalConnector,
  taintSourceLabel,
  toolEffect,
  WEBHOOK_TAINT_SOURCE,
} from "@/gateway/policy";
import { fenceUntrusted, newUntrustedNonce, systemWithPreamble } from "@/gateway/untrusted";
import { callStreamableTool, mcpCallTimeoutMs } from "@/mcp/http-client";
import { callGmailTool, isGmailConnector } from "@/gmail/gmail";
import { connectorAuthKind, connectorBearer, isNeedsSignIn, needsSignInMessage } from "@/mcp/oauth";
import { callMockTool, MOCK_CONNECTOR_ID } from "@/mcp/mock-server";
import { logEvent } from "@/ops/log";
import { recordModelError, recordRunFinished, recordToolError } from "@/otel/metrics";
import { approvalTimeoutMs, outcomeFromWait, type WaitEvent } from "@/runtime/approval-wait";
import { outputLimitMessage, resolveMaxOutputTokens } from "@/runtime/output-tokens";
import { sweepStaleRuns } from "@/runtime/stale";
import type { ModelProvider } from "@/seams/model";
import type { SecretStore } from "@/seams/secrets";
import type { Store } from "@/seams/store";

const NOT_GRANTED = "Not granted to this agent";

export interface ExecuteDeps {
  store: Store;
  models: ModelProvider;
  secrets?: SecretStore;
  /** `return` lets Inngest waitForEvent hold the run. `poll` waits in this process. */
  wait?: "return" | "poll";
  timeoutMs?: number;
  /** Inngest attempt number. Zero for the inline engine. */
  attempt?: number;
}

/**
 * One run. Called by the Inngest function and by the inline engine.
 * Granted tools are passed into generateText. Tool calls go through gateTool.
 * A run already marked running is left alone so a retry cannot call the model again.
 */
export async function executeAgentRun(runId: string, deps?: Partial<ExecuteDeps>): Promise<Run | null> {
  const resolved = await resolveDeps(deps);
  const tracer = trace.getTracer("sightform");
  return tracer.startActiveSpan("agent.run", async (span) => {
    try {
      span.setAttribute("run.id", runId);
      const result = await runLoop(runId, resolved, span);
      if (result) span.setAttribute("run.status", result.status);
      return result;
    } catch (error) {
      span.recordException(error instanceof Error ? error : new Error(String(error)));
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw error;
    } finally {
      span.end();
    }
  });
}

async function resolveDeps(deps?: Partial<ExecuteDeps>): Promise<ExecuteDeps> {
  if (deps?.store && deps.models) return { store: deps.store, models: deps.models, secrets: deps.secrets, wait: deps.wait, timeoutMs: deps.timeoutMs };
  const { getStore, getModels, getSecrets } = await import("@/server/container");
  return {
    store: deps?.store ?? (await getStore()),
    models: deps?.models ?? getModels(),
    secrets: deps?.secrets ?? getSecrets(),
  };
}

async function runLoop(runId: string, deps: ExecuteDeps, span: Span): Promise<Run | null> {
  const { store, models } = deps;
  await sweepStaleRuns(store);
  const claimed = await store.runs.claim(runId);
  if (!claimed) return store.runs.get(runId);

  let run = await store.runs.update(claimed.id, { traceId: span.spanContext().traceId });
  logEvent({ level: "info", msg: "Run started", run_id: run.id, agent_id: run.agentId, trace_id: run.traceId, step: "run" });
  const snapshot = run.agentVersionId ? await store.versions.get(run.agentVersionId) : null;
  if (!snapshot) return fail(store, run.id, "Agent version not found");
  if (snapshot.limits.maxSteps < 1) return fail(store, run.id, "This agent allows no steps.");
  const concurrency = snapshot.limits.concurrency && snapshot.limits.concurrency > 0 ? Math.min(8, snapshot.limits.concurrency) : 1;
  const inProgress = (await store.runs.list(run.agentId)).filter(
    (item) => item.id !== run.id && (item.status === "running" || item.status === "waiting_approval"),
  );
  if (inProgress.length >= concurrency) {
    return fail(store, run.id, `This agent already has ${concurrency} run${concurrency === 1 ? "" : "s"} in progress.`);
  }
  if (run.trigger === "webhook") run = await markTainted(store, run.id, WEBHOOK_TAINT_SOURCE);

  const org = await store.org.get();
  if (org?.paused) return stopForPause(store, run.id);
  const spentToday = await store.runs.spendToday();
  if (org && dailyCapReached(spentToday, org.dailyCapUsd)) {
    return stopForDailyCap(store, run.id, dailyCapMessage(spentToday, org.dailyCapUsd));
  }
  const spentAgent = await store.runs.spendToday(run.agentId);
  if (dailyCapReached(spentAgent, snapshot.limits.maxUsdPerDay)) {
    return stopForDailyCap(store, run.id, agentDailyCapMessage(spentAgent, snapshot.limits.maxUsdPerDay));
  }

  let model;
  try {
    model = await models.getModel(snapshot.model);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Model call failed";
    recordModelError();
    logEvent({ level: "error", msg: message, run_id: run.id, agent_id: run.agentId, trace_id: run.traceId, step: "llm" });
    return fail(store, run.id, message);
  }
  const price = models.price(snapshot.model);
  const maxOutputTokens = resolveMaxOutputTokens(models.id, snapshot.limits.maxOutputTokens);
  const estimate = estimateCallUsd(snapshot.instructions.length + run.input.length, maxOutputTokens, price);
  const connectors = await store.connectors.list();
  const tools = toolsFor(snapshot.tools, connectors);
  const secrets = deps.secrets;
  const waitMode = deps.wait ?? (process.env.RUN_ENGINE === "inngest" ? "return" : "poll");
  const timeoutMs = deps.timeoutMs ?? approvalTimeoutMs(snapshot.approval.expiresAfterHours);

  for (let step = 0; step < snapshot.limits.maxSteps; step += 1) {
    if ((await store.org.get())?.paused) return stopForPause(store, run.id);
    if (budgetDecision(run.costUsd, snapshot.limits.maxUsdPerRun, estimate) === "budget_exceeded") {
      return stopForBudget(store, run.id, run.costUsd);
    }
    await executeApprovedTools(store, secrets, run.id, snapshot, connectors);

    const messages = await history(store, run);
    const started = new Date();
    const startedMs = Date.now();
    try {
      const llmSpan = trace.getTracer("sightform").startSpan("llm.generate");
      let text = "";
      let tokensIn = 0;
      let tokensOut = 0;
      let finish = "";
      let calls: ToolRequest[] = [];
      try {
        const result = await generateText({
          model,
          system: systemWithPreamble(snapshot.instructions),
          messages,
          maxOutputTokens,
          ...(Object.keys(tools).length > 0 ? { tools } : {}),
        });
        text = result.text;
        tokensIn = result.usage.inputTokens ?? 0;
        tokensOut = result.usage.outputTokens ?? 0;
        calls = result.toolCalls.map((call) => ({ toolCallId: call.toolCallId, toolName: call.toolName, input: call.input }));
        finish = result.finishReason;
      } finally {
        llmSpan.end();
      }

      const ended = new Date();
      const stepCost = costUsd(tokensIn, tokensOut, price);
      await store.runs.appendStep(run.id, {
        kind: "llm",
        model: snapshot.model,
        tokensIn,
        tokensOut,
        costUsd: stepCost,
        text,
        input: JSON.stringify(messages),
        retries: deps.attempt ?? 0,
        ms: ended.getTime() - startedMs,
        startedAt: started,
        endedAt: ended,
      });
      const spent = sumStepCosts(await store.runs.steps(run.id));
      run = await store.runs.update(run.id, {
        costUsd: spent,
        tokensIn: run.tokensIn + tokensIn,
        tokensOut: run.tokensOut + tokensOut,
      });
      const over = spent > snapshot.limits.maxUsdPerRun + 1e-9;
      if (calls.length === 0 && !text.trim() && finish === "length") {
        const message = outputLimitMessage(maxOutputTokens);
        await store.runs.appendStep(run.id, { kind: "error", message, ms: 0, startedAt: ended, endedAt: ended });
        return fail(store, run.id, message);
      }
      if (calls.length === 0 || over) {
        const finished = await store.runs.update(run.id, {
          status: over ? "budget_exceeded" : "succeeded",
          output: text,
          endedAt: ended,
          error: over ? "Run cap exceeded after the model call" : undefined,
        });
        observeTerminal(finished, over ? "error" : "info", over ? "Run cap exceeded" : "Run finished");
        return finished;
      }

      for (const call of calls) {
        const outcome = await settleToolCall(store, secrets, run.id, snapshot, connectors, call, timeoutMs);
        if (outcome !== "waiting") continue;
        if (waitMode === "return") return store.runs.get(run.id);
        const pending = (await store.approvals.forRun(run.id)).find((item) => item.status === "pending");
        if (!pending) continue;
        const denied = await holdForDecision(store, run.id, pending.id, pending.expiresAt.getTime() - Date.now());
        if (denied) return denied;
        await executeApprovedTools(store, secrets, run.id, snapshot, connectors);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Model call failed";
      const ended = new Date();
      recordModelError();
      logEvent({ level: "error", msg: message, run_id: run.id, agent_id: run.agentId, trace_id: run.traceId, step: "llm" });
      await store.runs.appendStep(run.id, {
        kind: "error",
        message,
        ms: ended.getTime() - startedMs,
        startedAt: started,
        endedAt: ended,
      });
      return fail(store, run.id, message);
    }
  }

  return fail(store, run.id, "Step limit reached before a final answer");
}

interface ToolRequest {
  toolCallId: string;
  toolName: string;
  input: unknown;
}

function toolsFor(grants: ToolGrant[], connectors: Connector[]): ToolSet {
  const tools: ToolSet = {};
  for (const grant of grants) {
    if (grant.mode === "deny") continue;
    const connector = connectors.find((item) => item.id === grant.connectorId);
    const spec = connector?.tools.find((item) => item.name === grant.tool);
    if (spec?.allowed === false) continue;
    const name = modelToolName(grant.connectorId, grant.tool, grants);
    if (tools[name]) continue;
    const schema = spec?.inputSchema ?? schemaFor(grant.tool);
    tools[name] = tool({
      description: spec?.description ?? grant.tool,
      inputSchema: jsonSchema(schema),
    });
  }
  return tools;
}

function modelToolName(connectorId: string, toolName: string, grants: ToolGrant[]): string {
  const collision = grants.some((grant) => grant.tool === toolName && grant.connectorId !== connectorId && grant.mode !== "deny");
  if (connectorId === MOCK_CONNECTOR_ID && !collision) return toolName;
  return `${connectorId}__${toolName}`;
}

function resolveToolCall(name: string, connectors: Connector[], grants: ToolGrant[]): { connectorId: string; tool: string } {
  for (const connector of connectors) {
    const prefix = `${connector.id}__`;
    if (name.startsWith(prefix)) return { connectorId: connector.id, tool: name.slice(prefix.length) };
  }
  const grant = grants.find((item) => item.tool === name);
  return { connectorId: grant?.connectorId ?? MOCK_CONNECTOR_ID, tool: name };
}

function schemaFor(name: string): Record<string, unknown> {
  if (name === "send_note") {
    return {
      type: "object",
      properties: { to: { type: "string" }, body: { type: "string" } },
      additionalProperties: true,
    };
  }
  return {
    type: "object",
    properties: { id: { type: "string" } },
    additionalProperties: true,
  };
}

function idempotencyKey(runId: string, toolCallId: string): string {
  return `${runId}:${toolCallId}`;
}

async function history(store: Store, run: Run): Promise<ModelMessage[]> {
  const current = (await store.runs.get(run.id)) ?? run;
  const nonce = current.untrustedNonce ?? "";
  const prompt = current.trigger === "webhook" && nonce ? fenceUntrusted(current.input, WEBHOOK_TAINT_SOURCE, nonce) : current.input;
  const messages: ModelMessage[] = [{ role: "user", content: prompt }];
  const connectors = await store.connectors.list();
  for (const step of await store.runs.steps(run.id)) {
    if (step.kind !== "tool") continue;
    const id = step.call.idempotencyKey;
    const connector = connectors.find((item) => item.id === step.call.connectorId);
    const raw = plainText(step.call);
    const value =
      step.call.untrusted && nonce ? fenceUntrusted(raw, taintSourceLabel(connector?.name ?? step.call.connectorId, step.call.tool), nonce) : raw;
    messages.push({
      role: "assistant",
      content: [{ type: "tool-call", toolCallId: id, toolName: step.call.tool, input: step.call.args }],
    });
    messages.push({
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: id,
          toolName: step.call.tool,
          output: { type: "text", value },
        },
      ],
    });
  }
  return messages;
}

async function settleToolCall(
  store: Store,
  secrets: SecretStore | undefined,
  runId: string,
  snapshot: AgentVersion,
  connectors: Connector[],
  call: ToolRequest,
  timeoutMs: number,
): Promise<"recorded" | "waiting"> {
  const key = idempotencyKey(runId, call.toolCallId);
  if (await hasToolKey(store, runId, key)) return "recorded";
  const resolved = resolveToolCall(call.toolName, connectors, snapshot.tools);
  const args = callArgs(call.input);
  const spec = toolSpec(connectors, resolved.connectorId, resolved.tool);
  if (spec?.allowed === false) {
    await recordTool(store, secrets, connectors, runId, resolved, args, { error: "Not allowed" }, 0, key);
    return "recorded";
  }
  const approved = await callApproved(store, runId, call.toolCallId);
  const current = await store.runs.get(runId);
  const connector = connectors.find((item) => item.id === resolved.connectorId);
  const decision = gateTool({
    grants: snapshot.tools,
    connectorId: resolved.connectorId,
    tool: resolved.tool,
    effect: toolEffect(resolved.tool),
    approved,
    policy: snapshot.approval,
    hints: spec ? effectiveHints(spec) : undefined,
    tainted: current?.tainted === true,
    writeCapable: forcesApprovalWhenTainted(connector, resolved.tool, spec),
  });
  if (decision === "deny") {
    const listed = snapshot.tools.some((grant) => grant.connectorId === resolved.connectorId && grant.tool === resolved.tool);
    await recordTool(store, secrets, connectors, runId, resolved, args, { error: listed ? "Denied" : NOT_GRANTED }, 0, key);
    return "recorded";
  }
  if (decision === "needs_approval") {
    const pending = await approvalForCall(store, runId, call.toolCallId);
    if (pending?.status === "pending") {
      await store.runs.update(runId, { status: "waiting_approval" });
      return "waiting";
    }
    const now = new Date();
    const approval = await store.approvals.create({
      runId,
      stepId: "",
      connectorId: resolved.connectorId,
      tool: resolved.tool,
      args,
      reason: explainApproval({
        grants: snapshot.tools,
        connectorId: resolved.connectorId,
        tool: resolved.tool,
        effect: toolEffect(resolved.tool),
        policy: snapshot.approval,
        hints: spec ? effectiveHints(spec) : undefined,
        tainted: current?.tainted === true,
        writeCapable: forcesApprovalWhenTainted(connector, resolved.tool, spec),
        taintSources: current?.taintSources,
      }),
      expiresAt: new Date(Date.now() + timeoutMs),
    });
    await store.runs.appendStep(runId, { kind: "approval", approvalId: approval.id, toolCallId: call.toolCallId, startedAt: now, endedAt: now });
    await store.runs.update(runId, { status: "waiting_approval" });
    return "waiting";
  }
  await executeGrantedTool(store, secrets, connectors, runId, resolved, args, key);
  return "recorded";
}

/** Runs an approved write that has not been stored under its tool-call key. */
async function executeApprovedTools(
  store: Store,
  secrets: SecretStore | undefined,
  runId: string,
  snapshot: AgentVersion,
  connectors: Connector[],
): Promise<void> {
  const steps = await store.runs.steps(runId);
  const approvals = await store.approvals.forRun(runId);
  for (const step of steps) {
    if (step.kind !== "approval" || !step.toolCallId) continue;
    const approval = approvals.find((item) => item.id === step.approvalId);
    if (approval?.status !== "approved") continue;
    const key = idempotencyKey(runId, step.toolCallId);
    if (steps.some((item) => item.kind === "tool" && item.call.idempotencyKey === key)) continue;
    const resolved = { connectorId: approval.connectorId || MOCK_CONNECTOR_ID, tool: approval.tool };
    const spec = toolSpec(connectors, resolved.connectorId, resolved.tool);
    if (spec?.allowed === false) continue;
    const decision = gateTool({
      grants: snapshot.tools,
      connectorId: resolved.connectorId,
      tool: resolved.tool,
      effect: toolEffect(resolved.tool),
      approved: true,
      policy: snapshot.approval,
      hints: spec ? effectiveHints(spec) : undefined,
    });
    if (decision !== "allow") continue;
    await executeGrantedTool(store, secrets, connectors, runId, resolved, approval.args, key);
  }
}

function toolSpec(connectors: Connector[], connectorId: string, toolName: string): ConnectorTool | undefined {
  return connectors.find((item) => item.id === connectorId)?.tools.find((item) => item.name === toolName);
}

async function callApproved(store: Store, runId: string, toolCallId: string): Promise<boolean> {
  const approval = await approvalForCall(store, runId, toolCallId);
  return approval?.status === "approved";
}

async function approvalForCall(store: Store, runId: string, toolCallId: string) {
  const steps = await store.runs.steps(runId);
  const marker = steps.find((step) => step.kind === "approval" && step.toolCallId === toolCallId);
  if (!marker || marker.kind !== "approval") return undefined;
  return store.approvals.get(marker.approvalId);
}

async function hasToolKey(store: Store, runId: string, key: string): Promise<boolean> {
  const steps = await store.runs.steps(runId);
  return steps.some((step) => step.kind === "tool" && step.call.idempotencyKey === key);
}

async function executeGrantedTool(
  store: Store,
  secrets: SecretStore | undefined,
  connectors: Connector[],
  runId: string,
  resolved: { connectorId: string; tool: string },
  args: unknown,
  key: string,
): Promise<void> {
  if (await hasToolKey(store, runId, key)) return;
  const connector = connectors.find((item) => item.id === resolved.connectorId) ?? (await store.connectors.get(resolved.connectorId));
  const started = Date.now();
  const external = connector ? isExternalConnector(connector) : false;
  const gmail = connector ? isGmailConnector(connector) : false;
  const oauth = connector ? connectorAuthKind(connector) === "oauth" : false;
  const raw = gmail && connector
    ? await callGmailTool({ connector, secrets, name: resolved.tool, args })
    : external && connector
    ? await callStreamableTool({
        url: connector.url,
        secret: oauth ? await connectorBearer(connector, secrets) : await readSecret(secrets, connector),
        name: resolved.tool,
        args,
        timeoutMs: mcpCallTimeoutMs(),
        refresh: oauth ? () => connectorBearer(connector, secrets, { forceRefresh: true }) : undefined,
        signInName: oauth ? connector.name : undefined,
      })
    : callMockTool(resolved.tool);
  if (isNeedsSignIn(raw.error)) {
    if (connector) await store.connectors.save({ ...connector, status: "needs_signin", statusMessage: needsSignInMessage(connector.name) });
    throw new Error(raw.error);
  }
  if (external && connector) await markTainted(store, runId, taintSourceLabel(connector.name, resolved.tool));
  await recordTool(store, secrets, connectors, runId, resolved, args, raw, Date.now() - started, key, external);
}

async function readSecret(secrets: SecretStore | undefined, connector: Connector): Promise<string | null> {
  if (!connector.authSecret || !secrets) return null;
  try {
    return await secrets.get(connector.authSecret);
  } catch {
    return null;
  }
}

async function markTainted(store: Store, runId: string, source: string): Promise<Run> {
  const current = await store.runs.get(runId);
  if (!current) throw new Error(`Run ${runId} not found`);
  const sources = current.taintSources ?? [];
  if (current.tainted && current.untrustedNonce && sources.includes(source)) return current;
  const next = sources.includes(source) ? sources : [...sources, source];
  return store.runs.update(runId, {
    tainted: true,
    taintSources: next,
    untrustedNonce: current.untrustedNonce ?? newUntrustedNonce(),
  });
}

async function recordTool(
  store: Store,
  secrets: SecretStore | undefined,
  connectors: Connector[],
  runId: string,
  resolved: { connectorId: string; tool: string },
  args: unknown,
  raw: { result?: unknown; error?: string },
  ms: number,
  key: string,
  untrusted = false,
): Promise<void> {
  if (await hasToolKey(store, runId, key)) return;
  const connector = connectors.find((item) => item.id === resolved.connectorId) ?? (await store.connectors.get(resolved.connectorId));
  if (connector) await readSecret(secrets, connector);
  const now = new Date();
  if (raw.error) {
    recordToolError(connector?.name ?? resolved.connectorId, resolved.tool);
    const current = await store.runs.get(runId);
    logEvent({
      level: "error",
      msg: raw.error,
      run_id: runId,
      agent_id: current?.agentId,
      trace_id: current?.traceId,
      step: "tool",
      tool: resolved.tool,
    });
  }
  await store.runs.appendStep(runId, {
    kind: "tool",
    call: {
      connectorId: resolved.connectorId,
      tool: resolved.tool,
      args,
      result: raw.result,
      error: raw.error,
      ms,
      idempotencyKey: key,
      untrusted: untrusted || undefined,
    },
    startedAt: now,
    endedAt: now,
  });
}

function callArgs(input: unknown): unknown {
  if (input && typeof input === "object") return input;
  if (typeof input === "string") {
    try {
      const parsed = JSON.parse(input) as unknown;
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      return { raw: input };
    }
  }
  return {};
}

function plainText(call: ToolCall): string {
  if (call.error) return call.error;
  if (typeof call.result === "string") return call.result;
  return JSON.stringify(call.result ?? null);
}

async function holdForDecision(store: Store, runId: string, approvalId: string, timeoutMs: number): Promise<Run | null> {
  const event = await pollDecision(store, approvalId, timeoutMs);
  if (outcomeFromWait(event) === "allow") return null;
  const paused = (await store.org.get())?.paused === true;
  return denyApprovalWait(store, runId, approvalId, event ? "rejected" : "expired", paused);
}

async function pollDecision(store: Store, approvalId: string, timeoutMs: number): Promise<WaitEvent> {
  const deadline = Date.now() + Math.max(0, timeoutMs);
  for (;;) {
    if ((await store.org.get())?.paused) return { status: "rejected" };
    const approval = await store.approvals.get(approvalId);
    if (approval && approval.status !== "pending") {
      return { status: approval.status === "approved" ? "approved" : "rejected" };
    }
    if (Date.now() >= deadline) return null;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

export async function denyApprovalWait(
  store: Store,
  runId: string,
  approvalId: string,
  reason: "expired" | "rejected",
  paused: boolean,
): Promise<Run> {
  const current = await store.approvals.get(approvalId);
  if (current?.status === "pending") {
    await store.approvals.decide(approvalId, { status: reason === "expired" ? "expired" : "rejected" });
  }
  const message = paused ? PAUSE_ALL_MESSAGE : reason === "expired" ? APPROVAL_TIMEOUT_MESSAGE : APPROVAL_REJECTED_MESSAGE;
  const now = new Date();
  const steps = await store.runs.steps(runId);
  if (!steps.some((step) => step.kind === "error" && step.message === message)) {
    await store.runs.appendStep(runId, { kind: "error", message, ms: 0, startedAt: now, endedAt: now });
  }
  return store.runs.update(runId, { status: paused ? "cancelled" : "failed", endedAt: now, error: message });
}

async function stopForPause(store: Store, runId: string): Promise<Run> {
  const now = new Date();
  await store.runs.appendStep(runId, { kind: "error", message: PAUSE_ALL_MESSAGE, ms: 0, startedAt: now, endedAt: now });
  return observeTerminal(await store.runs.update(runId, { status: "cancelled", endedAt: now, error: PAUSE_ALL_MESSAGE }), "info", PAUSE_ALL_MESSAGE);
}

async function stopForDailyCap(store: Store, runId: string, message: string): Promise<Run> {
  const now = new Date();
  await store.runs.appendStep(runId, {
    kind: "error",
    message,
    ms: 0,
    startedAt: now,
    endedAt: now,
  });
  return observeTerminal(
    await store.runs.update(runId, {
      status: "budget_exceeded",
      endedAt: now,
      costUsd: 0,
      error: message,
    }),
    "error",
    message,
  );
}

async function stopForBudget(store: Store, runId: string, spent: number): Promise<Run> {
  const now = new Date();
  await store.runs.appendStep(runId, {
    kind: "error",
    message: "Stopped before the model call because it would exceed the per-run cost cap.",
    ms: 0,
    startedAt: now,
    endedAt: now,
  });
  return observeTerminal(
    await store.runs.update(runId, {
      status: "budget_exceeded",
      endedAt: now,
      costUsd: spent,
      error: "Per-run cost cap would be exceeded",
    }),
    "error",
    "Per-run cost cap would be exceeded",
  );
}

async function fail(store: Store, runId: string, message: string): Promise<Run> {
  const now = new Date();
  const existing = await store.runs.steps(runId);
  if (!existing.some((step) => step.kind === "error")) {
    await store.runs.appendStep(runId, { kind: "error", message, ms: 0, startedAt: now, endedAt: now });
  }
  return observeTerminal(await store.runs.update(runId, { status: "failed", endedAt: now, error: message }), "error", message);
}

function observeTerminal(run: Run, level: "info" | "error", msg: string): Run {
  logEvent({ level, msg, run_id: run.id, agent_id: run.agentId, trace_id: run.traceId, step: "run" });
  recordRunFinished(run);
  return run;
}
