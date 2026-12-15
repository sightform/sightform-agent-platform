import { DEFAULT_APPROVAL, type ApprovalPolicy, type Connector, type ConnectorTool, type GrantMode, type ToolGrant } from "@/domain/types";
import { redactValue } from "@/gateway/redact";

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

/**
 * Used only when the grant has no explicit mode.
 * Annotations win: readOnlyHint is auto, destructiveHint or an unmarked tool is approve.
 * With no annotations, send/spend/delete approve and other names are auto.
 */
export function inferredMode(
  effect: ToolEffect,
  policy: ApprovalPolicy,
  hints?: { readOnlyHint?: boolean; destructiveHint?: boolean },
): GrantMode {
  if (policy.default === "approve-all") return "approve";
  if (hints) {
    if (hints.destructiveHint) return "approve";
    if (hints.readOnlyHint) return "auto";
    return "approve";
  }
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
  hints?: { readOnlyHint?: boolean; destructiveHint?: boolean };
  /** Outside content is already in this run. Write-capable calls then need approval. */
  tainted?: boolean;
  writeCapable?: boolean;
}): GateDecision {
  const grant = input.grants.find((item) => item.connectorId === input.connectorId && item.tool === input.tool);
  if (!grant) return "deny";
  const policy = input.policy ?? DEFAULT_APPROVAL;
  const override = policy.overrides[`${input.connectorId}/${input.tool}`] ?? policy.overrides[input.tool];
  const fallback = inferredMode(input.effect, policy, input.hints);
  const mode = grant.mode ? (override ? stricter(grant.mode, override) : grant.mode) : override ? stricter(override, fallback) : fallback;
  if (mode === "deny") return "deny";
  if (input.tainted && input.writeCapable && !input.approved) return "needs_approval";
  if (mode === "approve" && !input.approved) return "needs_approval";
  return "allow";
}

/** A tainted run forces these calls to approval. Deny is decided separately and still wins. */
export function forcesApprovalWhenTainted(connector: Connector | undefined, toolName: string, tool?: ConnectorTool): boolean {
  const mock = !connector || !isExternalConnector(connector);
  if (mock && toolEffect(toolName) !== "read") return true;
  if (!tool) return !mock;
  return isWriteCapable(tool);
}

export function taintSourceLabel(connectorName: string, tool: string): string {
  return `${connectorName}/${tool}`;
}

export const WEBHOOK_TAINT_SOURCE = "webhook/payload";

/** Why a call needs a person. Taint is named when it is what forced the approval. */
export function explainApproval(input: {
  grants: ToolGrant[];
  connectorId: string;
  tool: string;
  effect: ToolEffect;
  policy?: ApprovalPolicy;
  hints?: { readOnlyHint?: boolean; destructiveHint?: boolean };
  tainted?: boolean;
  writeCapable?: boolean;
  taintSources?: string[];
}): string {
  const grant = input.grants.find((item) => item.connectorId === input.connectorId && item.tool === input.tool);
  const policy = input.policy ?? DEFAULT_APPROVAL;
  const override = policy.overrides[`${input.connectorId}/${input.tool}`] ?? policy.overrides[input.tool];
  if (input.tainted && input.writeCapable && grant?.mode !== "deny" && override !== "deny") {
    const from = input.taintSources?.length ? input.taintSources.join(", ") : "an outside source";
    return `Taint: outside content from ${from} forces approval for this write-capable call`;
  }
  if (grant?.mode === "approve") return "Policy: grant mode is approve";
  if (override === "approve") return "Policy: approval override is approve";
  if (policy.default === "approve-all") return "Policy: approve-all";
  if (input.hints?.destructiveHint) return "Policy: destructive hint requires approval";
  if (input.hints && input.hints.readOnlyHint !== true) return "Policy: missing read-only hint is treated as write";
  return `Policy: ${input.effect} requires approval by name`;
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

export function isExternalConnector(connector: Connector): boolean {
  return connector.url !== "mock://local";
}

/** Owner override wins. Missing server hints are not read-only, so the tool is a write. */
export function effectiveHints(tool: ConnectorTool): { readOnlyHint?: boolean; destructiveHint?: boolean } {
  if (tool.effectOverride === "read-only") return { readOnlyHint: true };
  if (tool.effectOverride === "destructive") return { destructiveHint: true };
  if (tool.effectOverride === "write") return {};
  return { readOnlyHint: tool.readOnlyHint, destructiveHint: tool.destructiveHint };
}

export function isWriteCapable(tool: ConnectorTool): boolean {
  const hints = effectiveHints(tool);
  return hints.destructiveHint === true || hints.readOnlyHint !== true;
}

/** A write on an external connector, or a mock tool that sends. */
export function reachesOutside(connector: Connector, tool: ConnectorTool): boolean {
  if (!isExternalConnector(connector)) return toolEffect(tool.name) === "send";
  return isWriteCapable(tool);
}

export function hintLabel(tool: ConnectorTool): string {
  if (tool.readOnlyHint) return "hint: read-only";
  if (tool.destructiveHint) return "hint: destructive";
  return "hint: none (treated as write)";
}

/**
 * Every external tool is untrusted content. The warning fires when one of those is granted
 * together with a write that leaves the install (external write, or a mock send).
 */
export function blastRadiusWarning(grants: ToolGrant[], connectors: Connector[]): string | null {
  const specs = grants.flatMap((grant) => {
    if (grant.mode === "deny") return [];
    const connector = connectors.find((item) => item.id === grant.connectorId);
    const tool = connector?.tools.find((item) => item.name === grant.tool);
    if (!connector || !tool || tool.allowed === false) return [];
    return [{ connector, tool }];
  });
  const external = specs.some((item) => isExternalConnector(item.connector));
  const outsideWrite = specs.some((item) => reachesOutside(item.connector, item.tool));
  if (external && outsideWrite) {
    return "This agent reads untrusted content from an external connector and can also write outside this install.";
  }
  return null;
}

export function redactSecret<T>(value: T, secret: string | null): T {
  return redactValue(value, secret ? [secret] : []);
}
