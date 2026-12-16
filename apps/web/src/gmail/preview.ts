export function draftApprovalPreview(tool: string, args: unknown): { to: string; cc?: string; subject: string; body: string } | null {
  const name = tool.includes("__") ? tool.slice(tool.lastIndexOf("__") + 2) : tool;
  if (name !== "create_draft" || !args || typeof args !== "object") return null;
  const record = args as Record<string, unknown>;
  const to = typeof record.to === "string" ? record.to : "";
  const subject = typeof record.subject === "string" ? record.subject : "";
  const body = typeof record.body === "string" ? record.body : "";
  if (!to && !subject && !body) return null;
  const cc = typeof record.cc === "string" && record.cc.trim() ? record.cc : undefined;
  return { to, cc, subject, body: body.length > 280 ? `${body.slice(0, 280)}…` : body };
}
