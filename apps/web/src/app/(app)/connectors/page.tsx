import { Button, PageHeader } from "@sightform/ui";
import { formatWhen } from "@/domain/cost";
import { canWrite, type Connector } from "@/domain/types";
import { hintLabel } from "@/gateway/policy";
import { connectorAuthKind } from "@/mcp/oauth";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { addConnectorAction, disconnectConnectorAction, setToolAllowedAction, setToolEffectAction, syncConnectorAction } from "@/server/actions";
import { getStore } from "@/server/container";
import { createEnvSecretStore } from "@/seams/secrets";
import { currentSession } from "@/server/session";

export const dynamic = "force-dynamic";

export default async function ConnectorsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const session = await currentSession();
  const { error } = await searchParams;
  const store = await getStore();
  const connectors = await store.connectors.list();
  const secrets = createEnvSecretStore();
  const writable = session ? canWrite(session.role) : false;
  const owner = session?.role === "owner";
  const rows = await Promise.all(
    connectors.map(async (connector) => ({
      connector,
      secretSet: connector.authSecret ? await secrets.exists(connector.authSecret) : false,
    })),
  );

  return (
    <div>
      <PageHeader title="Connectors" subtitle="Streamable HTTP MCP servers. Tokens stay in the secret store." />
      {error ? <p className="sf-plate mt-4 px-4 py-3 text-[13px]">{error}</p> : null}

      {writable ? (
        <form action={addConnectorAction} className="sf-plate mt-6 grid max-w-xl gap-4 p-5">
          <h2 className="text-[16px] text-lg-ink">Add connector</h2>
          <div className="grid gap-1.5">
            <Label htmlFor="name">Name</Label>
            <Input id="name" name="name" required maxLength={80} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="url">URL</Label>
            <Input id="url" name="url" type="url" placeholder="https://mcp.example.com/mcp" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="authType">Auth</Label>
            <select id="authType" name="authType" className="sf-field" defaultValue="bearer">
              <option value="none">None</option>
              <option value="bearer">Bearer from env var</option>
              <option value="oauth">OAuth</option>
              <option value="gmail">Gmail</option>
            </select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="secretName">Auth env var</Label>
            <Input id="secretName" name="secretName" placeholder="MCP_TOKEN" autoComplete="off" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="oauthClientId">OAuth client id</Label>
            <Input id="oauthClientId" name="oauthClientId" autoComplete="off" placeholder="Leave empty to register dynamically" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="oauthClientSecret">OAuth client secret</Label>
            <Input id="oauthClientSecret" name="oauthClientSecret" type="password" autoComplete="off" placeholder="Only if the server gave you one" />
          </div>
          <Button type="submit" variant="black">
            Add connector
          </Button>
        </form>
      ) : null}

      <ul className="mt-6 grid gap-4">
        {rows.map(({ connector, secretSet }) => (
          <li key={connector.id} className="sf-plate grid gap-3 p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-[16px] text-lg-ink">{connector.name}</h2>
              <p className="text-[12px] text-lg-muted">{statusLabel(connector.status)}</p>
            </div>
            <p className="break-all text-[13px] text-lg-body">{connector.kind === "gmail" ? "Gmail drafts" : connector.url}</p>
            {connector.kind === "gmail" && connector.oauth?.accountEmail ? (
              <p className="text-[13px] text-lg-ink">Account {connector.oauth.accountEmail}</p>
            ) : null}
            <p className="text-[12px] text-lg-muted">
              {authLine(connector, secretSet)} · last sync {connector.lastSyncAt ? formatWhen(connector.lastSyncAt) : "never"}
            </p>
            {connector.statusMessage ? <p className="text-[13px] text-lg-ink">{connector.statusMessage}</p> : null}
            {writable && connector.url !== "mock://local" ? (
              <div className="flex flex-wrap gap-2">
                {connector.authType === "oauth" && connector.status !== "ok" ? (
                  <Button asChild variant="black" size="sm">
                    <a href={signInHref(connector)}>Sign in</a>
                  </Button>
                ) : null}
                {connector.authType === "oauth" && connector.status === "ok" ? (
                  <Button asChild variant="raised" size="sm">
                    <a href={signInHref(connector)}>Reconnect</a>
                  </Button>
                ) : null}
                {connector.authType === "oauth" ? (
                  <form action={disconnectConnectorAction}>
                    <input type="hidden" name="connectorId" value={connector.id} />
                    <Button type="submit" variant="ghost" size="sm">
                      Disconnect
                    </Button>
                  </form>
                ) : null}
                <form action={syncConnectorAction}>
                  <input type="hidden" name="connectorId" value={connector.id} />
                  <Button type="submit" variant="raised" size="sm">
                    Sync now
                  </Button>
                </form>
              </div>
            ) : null}
            {connector.tools.length === 0 ? (
              <p className="text-[13px] text-lg-muted">No tools yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] text-left text-[14px]">
                  <thead className="text-[12px] text-lg-muted">
                    <tr>
                      <th className="py-2 pr-3 font-medium">Tool</th>
                      <th className="py-2 pr-3 font-medium">Hints</th>
                      <th className="py-2 pr-3 font-medium">Effect</th>
                      <th className="py-2 font-medium">Allow</th>
                    </tr>
                  </thead>
                  <tbody>
                    {connector.tools.map((tool) => (
                      <tr key={tool.name} className="border-t border-lg-hairline">
                        <td className="py-2 pr-3">
                          <p className="text-lg-ink">{tool.name}</p>
                          <p className="text-[12px] text-lg-muted">{tool.description}</p>
                        </td>
                        <td className="py-2 pr-3 text-[12px] text-lg-muted">
                          {connector.url === "mock://local" ? (tool.readOnlyHint ? "hint: read-only" : "mock") : hintLabel(tool)}
                          {tool.untrusted ? " · untrusted" : ""}
                        </td>
                        <td className="py-2 pr-3">
                          {owner ? (
                            <form action={setToolEffectAction} className="flex flex-wrap items-center gap-2">
                              <input type="hidden" name="connectorId" value={connector.id} />
                              <input type="hidden" name="tool" value={tool.name} />
                              <select name="effect" defaultValue={tool.effectOverride ?? ""} aria-label={`${tool.name} effect`} className="sf-field h-8">
                                <option value="">Server hint</option>
                                <option value="read-only">Read-only</option>
                                <option value="write">Write</option>
                                <option value="destructive">Destructive</option>
                              </select>
                              <Button type="submit" variant="ghost" size="sm">
                                Save
                              </Button>
                            </form>
                          ) : (
                            <span className="text-[12px] text-lg-muted">{tool.effectOverride ?? "server hint"}</span>
                          )}
                        </td>
                        <td className="py-2">
                          {writable ? (
                            <form action={setToolAllowedAction}>
                              <input type="hidden" name="connectorId" value={connector.id} />
                              <input type="hidden" name="tool" value={tool.name} />
                              <input type="hidden" name="allowed" value={tool.allowed === false ? "1" : "0"} />
                              <Button type="submit" variant="ghost" size="sm">
                                {tool.allowed === false ? "Allow" : "Disallow"}
                              </Button>
                            </form>
                          ) : (
                            <span className="text-[12px] text-lg-muted">{tool.allowed === false ? "no" : "yes"}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function signInHref(connector: Connector): string {
  const path = connector.kind === "gmail" ? "/api/connectors/gmail/start" : "/api/connectors/oauth/start";
  return `${path}?connectorId=${connector.id}`;
}

function authLine(connector: Connector, secretSet: boolean): string {
  const kind = connectorAuthKind(connector);
  if (connector.kind === "gmail") return `Gmail · ${statusLabel(connector.status)}`;
  if (kind === "oauth") return `OAuth · ${statusLabel(connector.status)}`;
  if (kind === "bearer") return `${connector.authSecret?.key ?? "Bearer"}: ${secretSet ? "set" : "not set"}`;
  return "No auth";
}

function statusLabel(status: "ok" | "needs_signin" | "error"): string {
  if (status === "ok") return "Connected";
  if (status === "needs_signin") return "Needs sign-in";
  return "Error";
}
