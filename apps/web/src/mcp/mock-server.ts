import type { Connector } from "@/domain/types";

export const MOCK_CONNECTOR_ID = "mock";
export const MOCK_SECRET_REF = "connector/mock";
export const MOCK_SECRET_ENV = "MOCK_CONNECTOR_SECRET";

export const MOCK_CONNECTOR: Connector = {
  id: MOCK_CONNECTOR_ID,
  name: "Mock tools",
  url: "mock://local",
  authSecret: { key: MOCK_SECRET_REF },
  status: "ok",
  tools: [
    { name: "lookup_note", description: "Read a note", readOnlyHint: true },
    { name: "send_note", description: "Send a note" },
    { name: "delete_note", description: "Delete a note", destructiveHint: true },
  ],
};

export const DEMO_ARGS: Record<string, unknown> = {
  lookup_note: { id: "n1" },
  delete_note: { id: "n1" },
  send_note: { to: "ops@example.com", body: "Status note" },
};

/** In-process MCP stand-in. The secret is not an argument and is not part of the result. */
export function callMockTool(tool: string): { result?: unknown; error?: string } {
  if (tool === "lookup_note") return { result: { note: "Mock note" } };
  if (tool === "send_note") return { result: { sent: true } };
  if (tool === "delete_note") return { result: { deleted: true } };
  return { error: "Unknown tool" };
}
