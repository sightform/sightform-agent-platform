import type { Connector, ConnectorTool, ToolGrant } from "@/domain/types";
import { isWriteCapable, taintSourceLabel } from "@/gateway/policy";
import { isWebConnector, WEB_CONNECTOR_ID } from "@/web/connector";

export const OPEN_FETCH_WARNING =
  "This agent reads untrusted content from a private connector and can also send it out with an open web fetch.";

export function isPrivateRead(connector: Connector, tool: ConnectorTool): boolean {
  if (isWebConnector(connector)) return false;
  if (isWriteCapable(tool)) return false;
  return true;
}

export function hasPrivateReader(grants: ToolGrant[], connectors: Connector[]): boolean {
  return grants.some((grant) => {
    if (grant.mode === "deny") return false;
    const connector = connectors.find((item) => item.id === grant.connectorId);
    const tool = connector?.tools.find((item) => item.name === grant.tool);
    if (!connector || !tool || tool.allowed === false) return false;
    return isPrivateRead(connector, tool);
  });
}

export function openFetchGrant(grants: ToolGrant[]): ToolGrant | undefined {
  return grants.find((grant) => grant.connectorId === WEB_CONNECTOR_ID && grant.tool === "web_fetch" && grant.mode !== "deny");
}

/** Static builder warning. An empty allowlist plus a private read is an outbound path. */
export function openFetchWarning(grants: ToolGrant[], connectors: Connector[]): string | null {
  const fetchGrant = openFetchGrant(grants);
  if (!fetchGrant || (fetchGrant.allowlist ?? []).length > 0) return null;
  if (!hasPrivateReader(grants, connectors)) return null;
  return OPEN_FETCH_WARNING;
}

/**
 * Open web_fetch needs a person after private data or outside content is already in the run.
 * Web-only agents, and any non-empty allowlist, fetch without that approval.
 */
export function openFetchApprovalReason(input: {
  connectorId: string;
  tool: string;
  grant?: ToolGrant;
  grants: ToolGrant[];
  connectors: Connector[];
  sources: string[];
}): string | null {
  if (input.connectorId !== WEB_CONNECTOR_ID || input.tool !== "web_fetch") return null;
  const grant = input.grant ?? openFetchGrant(input.grants);
  if (!grant || grant.mode === "deny") return null;
  if ((grant.allowlist ?? []).length > 0) return null;
  if (!hasPrivateReader(input.grants, input.connectors)) return null;
  const sources = [...new Set(input.sources.filter(Boolean))];
  if (sources.length === 0) return null;
  return `Exfiltration: an open web_fetch after ${sources.join(", ")} needs approval`;
}

export function privateReadSource(connector: Connector, tool: ConnectorTool): string | null {
  if (!isPrivateRead(connector, tool)) return null;
  return taintSourceLabel(connector.name, tool.name);
}
