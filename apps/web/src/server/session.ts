import { cookies } from "next/headers";
import { SESSION_COOKIE } from "@/seams/auth";
import { getAuth } from "@/server/container";
import type { Session } from "@/domain/types";

export async function currentSession(): Promise<Session | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  const req = new Request("http://internal/api/auth/session", {
    headers: token ? { cookie: `${SESSION_COOKIE}=${encodeURIComponent(token)}` } : {},
  });
  return getAuth().getSession(req);
}
