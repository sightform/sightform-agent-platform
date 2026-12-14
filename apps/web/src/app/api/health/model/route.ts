import { checkModelHealth } from "@/seams/model";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** llama.cpp reachability. mock and gemini return ok without contacting a server. */
export async function GET() {
  const body = await checkModelHealth();
  return Response.json(body, { status: body.ok ? 200 : 503 });
}
