import { randomUUID } from "node:crypto";
import type { Agent, AgentVersion } from "@/domain/types";

/** Deep copy so a later draft edit cannot change a published snapshot. */
export function snapshotAgent(agent: Agent, version: number, now = new Date()): AgentVersion {
  return {
    id: randomUUID(),
    agentId: agent.id,
    version,
    instructions: agent.instructions,
    model: { ...agent.model },
    tools: agent.tools.map((tool) => ({ ...tool })),
    triggers: structuredClone(agent.triggers),
    approval: { default: agent.approval.default, overrides: { ...agent.approval.overrides }, expiresAfterHours: agent.approval.expiresAfterHours },
    limits: { ...agent.limits },
    createdAt: now,
  };
}
