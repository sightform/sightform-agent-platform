import { traceHealth } from "@/otel/health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const body = await traceHealth();
  return Response.json(body);
}
