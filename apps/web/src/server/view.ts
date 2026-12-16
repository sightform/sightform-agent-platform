import type { Approval, Run, Step } from "@/domain/types";

export interface RunView {
  agentName: string;
  run: {
    id: string;
    agentId: string;
    status: Run["status"];
    trigger: string;
    input: string;
    output: string | null;
    costUsd: number;
    tokensIn: number;
    tokensOut: number;
    traceId: string;
    agentVersion: number;
    error: string | null;
    startedAt: string;
    endedAt: string | null;
    tainted: boolean;
    taintSources: string[];
    isTest: boolean;
    traceHref: string | null;
  };
  steps: Array<{
    id: string;
    idx: number;
    kind: Step["kind"];
    text?: string;
    message?: string;
    tokensIn?: number;
    tokensOut?: number;
    costUsd?: number;
    ms?: number;
    model?: string;
    tool?: string;
    approvalId?: string;
    detail?: string;
    input?: string;
    output?: string;
    args?: string;
    result?: string;
    error?: string;
    retries?: number;
    idempotencyKey?: string;
    toolStatus?: string;
  }>;
  pendingApproval: {
    id: string;
    tool: string;
    reason: string;
    args: string;
  } | null;
}

export function traceHref(endpoint: string | undefined, traceId: string): string | null {
  const base = endpoint?.trim().replace(/\/$/, "");
  if (!base || !traceId) return null;
  return `${base}/traces/${traceId}`;
}

export function toRunView(run: Run, steps: Step[], agentName: string, approvals: Approval[] = [], otlpEndpoint?: string): RunView {
  const pending = approvals.find((item) => item.status === "pending") ?? null;
  return {
    agentName,
    run: {
      id: run.id,
      agentId: run.agentId,
      status: run.status,
      trigger: run.trigger,
      input: run.input,
      output: run.output ?? null,
      costUsd: run.costUsd,
      tokensIn: run.tokensIn,
      tokensOut: run.tokensOut,
      traceId: run.traceId,
      agentVersion: run.agentVersion,
      error: run.error ?? null,
      startedAt: run.startedAt.toISOString(),
      endedAt: run.endedAt ? run.endedAt.toISOString() : null,
      tainted: run.tainted === true,
      taintSources: run.taintSources ?? [],
      isTest: run.isTest === true,
      traceHref: traceHref(otlpEndpoint, run.traceId),
    },
    pendingApproval: pending
      ? { id: pending.id, tool: pending.tool, reason: pending.reason, args: JSON.stringify(pending.args) }
      : null,
    steps: steps.map((step) => {
      if (step.kind === "llm") {
        return {
          id: step.id,
          idx: step.idx,
          kind: step.kind,
          text: step.text,
          tokensIn: step.tokensIn,
          tokensOut: step.tokensOut,
          costUsd: step.costUsd,
          ms: step.ms,
          model: `${step.model.provider}/${step.model.model}`,
          input: step.input,
          output: step.text,
          retries: step.retries ?? 0,
        };
      }
      if (step.kind === "error") {
        return { id: step.id, idx: step.idx, kind: step.kind, message: step.message, ms: step.ms, error: step.message, retries: 0 };
      }
      if (step.kind === "tool") {
        const detail = step.call.error ?? (step.call.result === undefined ? "" : typeof step.call.result === "string" ? step.call.result : JSON.stringify(step.call.result));
        return {
          id: step.id,
          idx: step.idx,
          kind: step.kind,
          tool: step.call.tool,
          ms: step.call.ms,
          detail,
          args: JSON.stringify(step.call.args ?? {}),
          result: step.call.result === undefined ? undefined : typeof step.call.result === "string" ? step.call.result : JSON.stringify(step.call.result),
          error: step.call.error,
          retries: step.call.retries ?? 0,
          idempotencyKey: step.call.idempotencyKey,
          toolStatus: step.call.status,
        };
      }
      const approval = approvals.find((item) => item.id === step.approvalId);
      return {
        id: step.id,
        idx: step.idx,
        kind: step.kind,
        approvalId: step.approvalId,
        tool: approval?.tool,
        detail: approval ? `${approval.reason} · ${approval.status}` : undefined,
      };
    }),
  };
}
