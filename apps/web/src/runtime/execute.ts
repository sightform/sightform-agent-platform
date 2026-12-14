import { generateText } from "ai";
import { trace, type Span, SpanStatusCode } from "@opentelemetry/api";
import { budgetDecision, costUsd, dailyCapMessage, dailyCapReached, estimateCallUsd, sumStepCosts } from "@/domain/cost";
import { APPROVAL_REJECTED_MESSAGE, APPROVAL_TIMEOUT_MESSAGE, PAUSE_ALL_MESSAGE, type Run, type Step } from "@/domain/types";
import { gateTool, nextDemoAction, redactSecret, toolEffect, type DemoStep } from "@/gateway/policy";
import { callMockTool, DEMO_ARGS, MOCK_CONNECTOR_ID } from "@/mcp/mock-server";
import { approvalTimeoutMs, outcomeFromWait, type WaitEvent } from "@/runtime/approval-wait";
import type { ModelProvider } from "@/seams/model";
import type { SecretStore } from "@/seams/secrets";
import type { Store } from "@/seams/store";

const MAX_OUTPUT_TOKENS = 256;

export interface ExecuteDeps {
  store: Store;
  models: ModelProvider;
  secrets?: SecretStore;
  /** `return` lets Inngest waitForEvent hold the run. `poll` waits in this process. */
  wait?: "return" | "poll";
  timeoutMs?: number;
}

/**
 * One manual run. Called by the Inngest function and by the inline engine.
 * The per-run USD cap is checked before the model is contacted.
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
  const claimed = await store.runs.claim(runId);
  if (!claimed) return store.runs.get(runId);

  let run = await store.runs.update(claimed.id, { traceId: span.spanContext().traceId });
  const agent = await store.agents.get(run.agentId);
  if (!agent) return fail(store, run.id, "Agent not found");
  if (agent.limits.maxSteps < 1) return fail(store, run.id, "This agent allows no steps.");

  const org = await store.org.get();
  if (org?.paused) return stopForPause(store, run.id);
  const spentToday = await store.runs.spendToday();
  if (org && dailyCapReached(spentToday, org.dailyCapUsd)) {
    return stopForDailyCap(store, run.id, dailyCapMessage(spentToday, org.dailyCapUsd));
  }

  let model;
  try {
    model = await models.getModel(agent.model);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Model call failed";
    return fail(store, run.id, message);
  }
  const price = models.price(agent.model);
  const estimate = estimateCallUsd(agent.instructions.length + run.input.length, MAX_OUTPUT_TOKENS, price);

  const secrets = deps.secrets;
  const waitMode = deps.wait ?? (process.env.RUN_ENGINE === "inngest" ? "return" : "poll");
  const timeoutMs = deps.timeoutMs ?? approvalTimeoutMs(agent.approval.expiresAfterHours);
  for (let step = 0; step < agent.limits.maxSteps; step += 1) {
    if ((await store.org.get())?.paused) return stopForPause(store, run.id);
    if (budgetDecision(run.costUsd, agent.limits.maxUsdPerRun, estimate) === "budget_exceeded") {
      return stopForBudget(store, run.id, run.costUsd);
    }

    if (agent.tools.length > 0 && models.id === "mock") {
      const action = nextDemoAction(await demoSteps(store, run.id));
      if (action.type === "wait") {
        const pending = (await store.approvals.forRun(run.id)).find((item) => item.status === "pending");
        if (!pending || waitMode === "return") return store.runs.get(run.id);
        const denied = await holdForDecision(store, run.id, pending.id, pending.expiresAt.getTime() - Date.now());
        if (denied) return denied;
        continue;
      }
      if (action.type === "call") {
        const pause = await applyTool(store, secrets, run.id, agent.tools, action.tool, timeoutMs);
        if (!pause) continue;
        if (waitMode === "return") return store.runs.get(run.id);
        const denied = await holdForDecision(store, run.id, pause.approvalId, pause.timeoutMs);
        if (denied) return denied;
        continue;
      }
    }

    const comments = (await store.approvals.forRun(run.id)).map((item) => item.comment?.trim()).filter((item): item is string => Boolean(item));
    const prompt = comments.length ? `${run.input}\n\nApprover comment: ${comments.join(" ")}` : run.input;

    const started = new Date();
    const startedMs = Date.now();
    try {
      const llmSpan = trace.getTracer("sightform").startSpan("llm.generate");
      let text = "";
      let tokensIn = 0;
      let tokensOut = 0;
      try {
        const result = await generateText({
          model,
          system: agent.instructions,
          prompt,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
        });
        text = result.text;
        tokensIn = result.usage.inputTokens ?? 0;
        tokensOut = result.usage.outputTokens ?? 0;
      } finally {
        llmSpan.end();
      }

      const ended = new Date();
      const stepCost = costUsd(tokensIn, tokensOut, price);
      await store.runs.appendStep(run.id, {
        kind: "llm",
        model: agent.model,
        tokensIn,
        tokensOut,
        costUsd: stepCost,
        text,
        ms: ended.getTime() - startedMs,
        startedAt: started,
        endedAt: ended,
      });
      // A granted read already ran above. This model reply closes the run.
      const spent = sumStepCosts(await store.runs.steps(run.id));
      const over = spent > agent.limits.maxUsdPerRun + 1e-9;
      run = await store.runs.update(run.id, {
        status: over ? "budget_exceeded" : "succeeded",
        output: text,
        endedAt: ended,
        costUsd: spent,
        tokensIn: run.tokensIn + tokensIn,
        tokensOut: run.tokensOut + tokensOut,
        error: over ? "Run cap exceeded after the model call" : undefined,
      });
      return run;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Model call failed";
      const ended = new Date();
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

async function demoSteps(store: Store, runId: string): Promise<DemoStep[]> {
  const steps = await store.runs.steps(runId);
  const approvals = await store.approvals.forRun(runId);
  return steps.map((step) => stepToDemo(step, approvals));
}

function stepToDemo(step: Step, approvals: { id: string; tool: string; status: string }[]): DemoStep {
  if (step.kind === "tool") return { kind: "tool", tool: step.call.tool };
  if (step.kind === "approval") {
    const approval = approvals.find((item) => item.id === step.approvalId);
    return { kind: "approval", tool: approval?.tool, status: approval?.status ?? "pending" };
  }
  if (step.kind === "llm") return { kind: "llm" };
  return { kind: "other" };
}

async function applyTool(
  store: Store,
  secrets: SecretStore | undefined,
  runId: string,
  grants: { connectorId: string; tool: string }[],
  tool: string,
  timeoutMs: number,
): Promise<{ approvalId: string; timeoutMs: number } | null> {
  const now = new Date();
  const args = DEMO_ARGS[tool] ?? {};
  const approved = (await store.approvals.forRun(runId)).some((item) => item.tool === tool && item.status === "approved");
  const decision = gateTool({ grants, connectorId: MOCK_CONNECTOR_ID, tool, effect: toolEffect(tool), approved });
  if (decision === "deny") {
    await store.runs.appendStep(runId, {
      kind: "tool",
      call: { connectorId: MOCK_CONNECTOR_ID, tool, args, error: "Not granted to this agent", ms: 0, idempotencyKey: `${runId}:${tool}` },
      startedAt: now,
      endedAt: now,
    });
    return null;
  }
  if (decision === "needs_approval") {
    const approval = await store.approvals.create({
      runId,
      stepId: "",
      connectorId: MOCK_CONNECTOR_ID,
      tool,
      args,
      reason: `${toolEffect(tool)} needs approval`,
      expiresAt: new Date(Date.now() + timeoutMs),
    });
    await store.runs.appendStep(runId, { kind: "approval", approvalId: approval.id, startedAt: now, endedAt: now });
    await store.runs.update(runId, { status: "waiting_approval" });
    return { approvalId: approval.id, timeoutMs };
  }
  const connector = await store.connectors.get(MOCK_CONNECTOR_ID);
  const secret = connector?.authSecret && secrets ? await secrets.get(connector.authSecret) : null;
  const raw = callMockTool(tool);
  const safe = redactSecret(raw, secret);
  await store.runs.appendStep(runId, {
    kind: "tool",
    call: {
      connectorId: MOCK_CONNECTOR_ID,
      tool,
      args: redactSecret(args, secret),
      result: safe.result,
      error: safe.error,
      ms: 1,
      idempotencyKey: `${runId}:${tool}`,
    },
    startedAt: now,
    endedAt: now,
  });
  return null;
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
  return store.runs.update(runId, { status: "cancelled", endedAt: now, error: PAUSE_ALL_MESSAGE });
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
  return store.runs.update(runId, {
    status: "budget_exceeded",
    endedAt: now,
    costUsd: 0,
    error: message,
  });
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
  return store.runs.update(runId, {
    status: "budget_exceeded",
    endedAt: now,
    costUsd: spent,
    error: "Per-run cost cap would be exceeded",
  });
}

async function fail(store: Store, runId: string, message: string): Promise<Run> {
  const now = new Date();
  const existing = await store.runs.steps(runId);
  if (!existing.some((step) => step.kind === "error")) {
    await store.runs.appendStep(runId, { kind: "error", message, ms: 0, startedAt: now, endedAt: now });
  }
  return store.runs.update(runId, { status: "failed", endedAt: now, error: message });
}
