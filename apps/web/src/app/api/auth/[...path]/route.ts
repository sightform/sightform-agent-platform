import { getAuth } from "@/server/container";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(req: Request) {
  return getAuth().handler(req);
}

export const GET = handle;
export const POST = handle;
