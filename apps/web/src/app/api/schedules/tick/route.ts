import { canWrite } from "@/domain/types";
import { getEngine, getStore } from "@/server/container";
import { currentSession } from "@/server/session";
import { tickSchedules } from "@/triggers/schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Same tick the Inngest cron runs. Signed-in builders can fire it in tests and demos. */
export async function POST() {
  const session = await currentSession();
  if (!session || !canWrite(session.role)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const created = await tickSchedules(await getStore(), getEngine(), new Date());
  return Response.json({ created });
}
