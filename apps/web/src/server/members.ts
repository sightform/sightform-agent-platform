import { randomBytes } from "node:crypto";
import type { Role, User } from "@/domain/types";
import type { SecretStore } from "@/seams/secrets";
import type { Store } from "@/seams/store";

const ROLES: Role[] = ["owner", "builder", "approver", "viewer"];

export function memberRevealKey(userId: string): string {
  return `member/reveal/${userId}`;
}

export function isRole(value: string): value is Role {
  return ROLES.includes(value as Role);
}

export async function inviteMember(
  store: Store,
  secrets: SecretStore,
  input: { email: string; role: Role; password?: string },
): Promise<{ ok: true; user: User; password: string } | { ok: false; error: string }> {
  const email = input.email.trim().toLowerCase();
  if (!email.includes("@") || email.length > 200) return { ok: false, error: "Enter an email address." };
  if (await store.users.findByEmail(email)) return { ok: false, error: "That email is already a member." };
  const password = input.password ?? randomBytes(18).toString("base64url");
  const user = await store.users.create({ email, role: input.role, password });
  await secrets.set({ key: memberRevealKey(user.id) }, password);
  return { ok: true, user, password };
}

/** Read the one-time password and delete it. A second read returns null. */
export async function takeInvitePassword(secrets: SecretStore, userId: string): Promise<string | null> {
  const key = memberRevealKey(userId);
  try {
    const password = await secrets.get({ key });
    await secrets.delete({ key });
    return password;
  } catch {
    return null;
  }
}

export async function changeMemberRole(store: Store, input: { userId: string; role: Role }): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await store.users.get(input.userId);
  if (!user) return { ok: false, error: "That member is gone." };
  if (user.role === "owner" && input.role !== "owner" && (await ownerCount(store)) < 2) {
    return { ok: false, error: "The last owner cannot be demoted." };
  }
  await store.users.setRole(input.userId, input.role);
  return { ok: true };
}

export async function removeMember(store: Store, userId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await store.users.get(userId);
  if (!user) return { ok: false, error: "That member is gone." };
  if (user.role === "owner" && (await ownerCount(store)) < 2) {
    return { ok: false, error: "The last owner cannot be removed." };
  }
  await store.users.remove(userId);
  return { ok: true };
}

async function ownerCount(store: Store): Promise<number> {
  const users = await store.users.list();
  return users.filter((user) => user.role === "owner").length;
}
