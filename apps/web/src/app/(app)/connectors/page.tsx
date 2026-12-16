import { redirect } from "next/navigation";
import { Button, PageHeader } from "@sightform/ui";
import { allows } from "@/server/access";
import { canWrite, type Connector } from "@/domain/types";
import { ConnectorList, type ConnectorRow } from "@/components/connector-list";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { addConnectorAction } from "@/server/actions";
import { getStore } from "@/server/container";
import { createEnvSecretStore } from "@/seams/secrets";
import { currentSession } from "@/server/session";

export const dynamic = "force-dynamic";

export default async function ConnectorsPage({ searchParams }: { searchParams: Promise<{ error?: string; added?: string }> }) {
  const session = await currentSession();
  if (!session) redirect("/login");
  if (!allows(session.role, "connectors")) redirect("/agents?error=Connectors%20are%20limited%20to%20the%20owner");
  const { error, added } = await searchParams;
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

      <ConnectorList rows={rows.map(toRow)} writable={writable} owner={owner} addedId={added} />
    </div>
  );
}

function toRow({ connector, secretSet }: { connector: Connector; secretSet: boolean }): ConnectorRow {
  return {
    id: connector.id,
    name: connector.name,
    url: connector.url,
    kind: connector.kind,
    authType: connector.authType,
    authSecretKey: connector.authSecret?.key,
    secretSet,
    accountEmail: connector.oauth?.accountEmail,
    status: connector.status,
    statusMessage: connector.statusMessage,
    lastSyncAt: connector.lastSyncAt ? connector.lastSyncAt.toISOString() : undefined,
    tools: connector.tools,
  };
}
