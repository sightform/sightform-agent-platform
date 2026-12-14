import { redirect } from "next/navigation";
import { Shell } from "@/components/shell";
import { getStore } from "@/server/container";
import { currentSession } from "@/server/session";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await currentSession();
  if (!session) redirect("/login");
  const org = await (await getStore()).org.get();
  return (
    <Shell user={session} orgName={org?.name ?? "Sightform"}>
      {children}
    </Shell>
  );
}
