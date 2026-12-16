import { executeAgentRun } from "@/runtime/execute";
import { currentSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Replays a run the way an Inngest retry does. An in-progress write becomes outcome unknown and is not called again. */
export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await currentSession();
  if (!session || session.role !== "owner") return new Response(null, { status: 403 });
  const { id } = await context.params;
  try {
    await executeAgentRun(id);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Replay failed";
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
  return Response.json({ ok: true });
}
