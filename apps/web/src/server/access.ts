import type { Role } from "@/domain/types";

export type Capability =
  | "readAgents"
  | "readRuns"
  | "writeAgents"
  | "approve"
  | "connectors"
  | "settings"
  | "members"
  | "ops";

const ALLOWED: Record<Capability, readonly Role[]> = {
  readAgents: ["owner", "builder", "viewer"],
  readRuns: ["owner", "builder", "approver", "viewer"],
  writeAgents: ["owner", "builder"],
  approve: ["owner", "approver"],
  connectors: ["owner"],
  settings: ["owner"],
  members: ["owner"],
  ops: ["owner"],
};

export function allows(role: Role, capability: Capability): boolean {
  return ALLOWED[capability].includes(role);
}

/** Null when the role may proceed. Otherwise a 403 the caller must not turn into a successful mutation. */
export function authorize(role: Role, capability: Capability): Response | null {
  if (allows(role, capability)) return null;
  return new Response("Forbidden", { status: 403 });
}
