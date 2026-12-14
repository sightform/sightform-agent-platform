import { DEFAULT_APPROVAL, type ApprovalPolicy, type GrantMode, type ToolGrant } from "@/domain/types";

export type ToolEffect = "read" | "send" | "spend" | "delete";
export type GateDecision = "deny" | "allow" | "needs_approval";

const MODE_RANK: Record<GrantMode, number> = { auto: 0, approve: 1, deny: 2 };

/** Send, spend, and delete need a person unless a grant mode says otherwise. Everything else is a read. */
export function toolEffect(name: string): ToolEffect {
  const tool = name.toLowerCase();
  if (tool.includes("send")) return "send";
  if (tool.includes("spend") || tool.includes("charge") || tool.includes("pay")) return "spend";
  if (tool.includes("delete") || tool.includes("remove")) return "delete";
  return "read";
}

function stricter(left: GrantMode, right: GrantMode): GrantMode {
  return MODE_RANK[left] >= MODE_RANK[right] ? left : right;
}

/** Used only when the grant has no explicit mode. Reads are auto. Send, spend, and delete approve. */
export function inferredMode(effect: ToolEffect, policy: ApprovalPolicy): GrantMode {
  if (policy.default === "approve-all") return "approve";
  return effect === "read" ? "auto" : "approve";
}

/**
 * Not granted is deny. An explicit mode is the grant. A policy override can only tighten it
 * (deny over approve over auto). Name inference fills in when the grant has no mode.
 */
export function gateTool(input: {
  grants: ToolGrant[];
  connectorId: string;
  tool: string;
  effect: ToolEffect;
  approved: boolean;
  policy?: ApprovalPolicy;
}): GateDecision {
  const grant = input.grants.find((item) => item.connectorId === input.connectorId && item.tool === input.tool);
  if (!grant) return "deny";
  const policy = input.policy ?? DEFAULT_APPROVAL;
  const override = policy.overrides[`${input.connectorId}/${input.tool}`] ?? policy.overrides[input.tool];
  const fallback = inferredMode(input.effect, policy);
  const mode = grant.mode ? (override ? stricter(grant.mode, override) : grant.mode) : override ? stricter(override, fallback) : fallback;
  if (mode === "deny") return "deny";
  if (mode === "approve" && !input.approved) return "needs_approval";
  return "allow";
}

export const DEMO_TOOL_ORDER = ["lookup_note", "delete_note", "send_note"] as const;

export type DemoStep =
  | { kind: "tool"; tool: string }
  | { kind: "approval"; tool?: string; status: string }
  | { kind: "llm" }
  | { kind: "other" };

/** Demo script for the mock model: read, then an ungranted delete, then a send that waits. */
export function nextDemoAction(steps: DemoStep[]): { type: "call"; tool: string } | { type: "wait" } | { type: "model" } {
  if (steps.some((step) => step.kind === "approval" && step.status === "pending")) return { type: "wait" };
  const called = new Set(steps.filter((step) => step.kind === "tool").map((step) => step.tool));
  for (const tool of DEMO_TOOL_ORDER) {
    if (!called.has(tool)) return { type: "call", tool };
  }
  return { type: "model" };
}

export function redactSecret<T>(value: T, secret: string | null): T {
  if (!secret) return value;
  const json = JSON.stringify(value);
  if (!json?.includes(secret)) return value;
  return JSON.parse(json.split(secret).join("[redacted]")) as T;
}
