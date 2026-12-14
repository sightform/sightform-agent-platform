import { describe, expect, it } from "vitest";
import { gateTool, nextDemoAction, redactSecret, toolEffect } from "./policy";

const grants = [
  { connectorId: "mock", tool: "lookup_note" },
  { connectorId: "mock", tool: "send_note" },
];

describe("MCP gateway", () => {
  it("classifies send, spend, and delete separately from reads", () => {
    expect(toolEffect("lookup_note")).toBe("read");
    expect(toolEffect("send_note")).toBe("send");
    expect(toolEffect("spend_budget")).toBe("spend");
    expect(toolEffect("delete_note")).toBe("delete");
  });

  it("allows a granted read, denies an ungranted tool, and holds send until approved", () => {
    expect(gateTool({ grants, connectorId: "mock", tool: "lookup_note", effect: "read", approved: false })).toBe("allow");
    expect(gateTool({ grants, connectorId: "mock", tool: "delete_note", effect: "delete", approved: false })).toBe("deny");
    expect(gateTool({ grants, connectorId: "mock", tool: "send_note", effect: "send", approved: false })).toBe("needs_approval");
    expect(gateTool({ grants, connectorId: "mock", tool: "send_note", effect: "send", approved: true })).toBe("allow");
  });

  it("uses deny over approve over auto, and an explicit mode over the name default", () => {
    const read = { connectorId: "mock", tool: "lookup_note", mode: "auto" as const };
    const send = { connectorId: "mock", tool: "send_note", mode: "auto" as const };
    expect(gateTool({ grants: [read], connectorId: "mock", tool: "lookup_note", effect: "read", approved: false, policy: { default: "approve-all", overrides: {}, expiresAfterHours: 24 } })).toBe("allow");
    expect(gateTool({ grants: [{ connectorId: "mock", tool: "lookup_note" }], connectorId: "mock", tool: "lookup_note", effect: "read", approved: false, policy: { default: "approve-all", overrides: {}, expiresAfterHours: 24 } })).toBe("needs_approval");
    expect(gateTool({ grants: [send], connectorId: "mock", tool: "send_note", effect: "send", approved: false })).toBe("allow");
    expect(
      gateTool({
        grants: [read],
        connectorId: "mock",
        tool: "lookup_note",
        effect: "read",
        approved: false,
        policy: { default: "auto-reads", overrides: { lookup_note: "deny" }, expiresAfterHours: 24 },
      }),
    ).toBe("deny");
    expect(
      gateTool({
        grants: [{ connectorId: "mock", tool: "lookup_note", mode: "approve" }],
        connectorId: "mock",
        tool: "lookup_note",
        effect: "read",
        approved: false,
        policy: { default: "auto-reads", overrides: { lookup_note: "auto" }, expiresAfterHours: 24 },
      }),
    ).toBe("needs_approval");
    expect(
      gateTool({
        grants: [{ connectorId: "mock", tool: "lookup_note", mode: "deny" }],
        connectorId: "mock",
        tool: "lookup_note",
        effect: "read",
        approved: true,
        policy: { default: "auto-reads", overrides: { lookup_note: "auto" }, expiresAfterHours: 24 },
      }),
    ).toBe("deny");
  });

  it("waits on a pending approval and does not repeat a finished tool", () => {
    expect(nextDemoAction([])).toEqual({ type: "call", tool: "lookup_note" });
    expect(nextDemoAction([{ kind: "tool", tool: "lookup_note" }])).toEqual({ type: "call", tool: "delete_note" });
    expect(
      nextDemoAction([
        { kind: "tool", tool: "lookup_note" },
        { kind: "tool", tool: "delete_note" },
        { kind: "approval", tool: "send_note", status: "pending" },
      ]),
    ).toEqual({ type: "wait" });
    expect(
      nextDemoAction([
        { kind: "tool", tool: "lookup_note" },
        { kind: "tool", tool: "delete_note" },
        { kind: "approval", tool: "send_note", status: "approved" },
      ]),
    ).toEqual({ type: "call", tool: "send_note" });
    expect(
      nextDemoAction([
        { kind: "tool", tool: "lookup_note" },
        { kind: "tool", tool: "delete_note" },
        { kind: "tool", tool: "send_note" },
      ]),
    ).toEqual({ type: "model" });
  });

  it("strips a secret value out of anything that would be stored", () => {
    const clean = redactSecret({ note: "hi", leak: "mock-secret-not-real" }, "mock-secret-not-real");
    expect(JSON.stringify(clean)).not.toContain("mock-secret-not-real");
    expect(JSON.stringify(clean)).toContain("[redacted]");
  });
});
