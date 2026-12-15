import { redirect } from "next/navigation";
import { Shell } from "@/components/shell";
import { getStore } from "@/server/container";
import { currentSession } from "@/server/session";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await currentSession();
  if (!session) redirect("/login");
  const store = await getStore();
  const [org, spendUsd, pending] = await Promise.all([store.org.get(), store.runs.spendToday(), store.approvals.pending()]);
  return (
    <Shell user={session} orgName={org?.name ?? "Sightform"} spendUsd={spendUsd} capUsd={org?.dailyCapUsd ?? 0} pendingApprovals={pending.length}>
      {children}
    </Shell>
  );
}
