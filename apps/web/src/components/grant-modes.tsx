import type { Connector, ToolGrant } from "@/domain/types";

export function GrantModeFields({
  connectors,
  grants,
  disabled,
}: {
  connectors: Connector[];
  grants: ToolGrant[];
  disabled?: boolean;
}) {
  return (
    <fieldset className="grid gap-3">
      <legend className="text-[13px] text-lg-ink">Tools</legend>
      {connectors.flatMap((connector) =>
        connector.tools.filter((tool) => tool.allowed !== false).map((tool) => {
          const grant = grants.find((item) => item.connectorId === connector.id && item.tool === tool.name);
          const selected = grant ? `${connector.id}/${tool.name}:${grant.mode ?? "inherit"}` : "";
          return (
            <label key={`${connector.id}/${tool.name}`} className="grid gap-1 text-[14px] text-lg-body">
              {tool.name}
              <select aria-label={`${tool.name} mode`} name="grantMode" className="sf-field" defaultValue={selected} disabled={disabled}>
                <option value="">Not granted</option>
                <option value={`${connector.id}/${tool.name}:inherit`}>Default</option>
                <option value={`${connector.id}/${tool.name}:auto`}>Auto</option>
                <option value={`${connector.id}/${tool.name}:approve`}>Approve</option>
                <option value={`${connector.id}/${tool.name}:deny`}>Deny</option>
              </select>
              <input
                name={`toolCap:${connector.id}/${tool.name}`}
                aria-label={`${tool.name} max calls`}
                defaultValue={grant?.maxCalls ?? ""}
                inputMode="numeric"
                placeholder="No cap"
                className="sf-field"
                disabled={disabled}
              />
              {connector.id === "web" && tool.name === "web_fetch" ? (
                <input
                  name="webAllowlist"
                  aria-label="Fetch domain allowlist"
                  defaultValue={(grant?.allowlist ?? []).join(", ")}
                  placeholder="Any public site"
                  className="sf-field"
                  disabled={disabled}
                />
              ) : null}
            </label>
          );
        }),
      )}
      <p className="text-[12px] text-lg-muted">Not granted is denied. Auto runs. Approve waits. Deny never runs. A write with no mode still waits for approval.</p>
    </fieldset>
  );
}
