import type { ToolGrant } from "@/domain/types";

export type ToolEffect = "read" | "send" | "spend" | "delete";
export type GateDecision = "deny" | "allow" | "needs_approval";

/** Send, spend, and delete need a person. Everything else is a read. */
export function toolEffect(name: string): ToolEffect {
  const tool = name.toLowerCase();
  if (tool.includes("send")) return "send";
  if (tool.includes("spend") || tool.includes("charge") || tool.includes("pay")) return "spend";
  if (tool.includes("delete") || tool.includes("remove")) return "delete";
  return "read";
}

export function gateTool(input: {
  grants: ToolGrant[];
  connectorId: string;
  tool: string;
  effect: ToolEffect;
  approved: boolean;
}): GateDecision {
  const granted = input.grants.some((grant) => grant.connectorId === input.connectorId && grant.tool === input.tool);
  if (!granted) return "deny";
  if (input.effect !== "read" && !input.approved) return "needs_approval";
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
