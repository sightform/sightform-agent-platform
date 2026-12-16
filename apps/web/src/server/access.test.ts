import { describe, expect, it } from "vitest";
import { createMemoryStore } from "@/db/memory-store";
import { createEnvSecretStore } from "@/seams/secrets";
import { authorize } from "./access";
import { changeMemberRole, inviteMember, removeMember, takeInvitePassword } from "./members";

describe("role gates", () => {
  it("returns 403 when a viewer activates or approves", () => {
    expect(authorize("viewer", "writeAgents")?.status).toBe(403);
    expect(authorize("viewer", "approve")?.status).toBe(403);
    expect(authorize("builder", "writeAgents")).toBeNull();
  });

  it("blocks a builder from Members and Ops", () => {
    expect(authorize("builder", "members")?.status).toBe(403);
    expect(authorize("builder", "ops")?.status).toBe(403);
    expect(authorize("builder", "writeAgents")).toBeNull();
    expect(authorize("approver", "approve")).toBeNull();
    expect(authorize("owner", "members")).toBeNull();
  });
});

describe("members", () => {
  it("shows the invite password once and refuses to remove the last owner", async () => {
    const store = createMemoryStore();
    const secrets = createEnvSecretStore({});
    const owner = await store.users.create({ email: "owner@sightform.local", role: "owner", password: "owner-dev-password" });
    const invited = await inviteMember(store, secrets, { email: "Approver@Client.example", role: "approver", password: "one-time-password-value" });
    expect(invited.ok).toBe(true);
    if (!invited.ok) return;
    expect(invited.user.email).toBe("approver@client.example");
    expect(await takeInvitePassword(secrets, invited.user.id)).toBe("one-time-password-value");
    expect(await takeInvitePassword(secrets, invited.user.id)).toBeNull();
    expect(await removeMember(store, owner.id)).toEqual({ ok: false, error: "The last owner cannot be removed." });
    expect(await changeMemberRole(store, { userId: owner.id, role: "viewer" })).toEqual({ ok: false, error: "The last owner cannot be demoted." });
    expect((await store.users.list()).some((user) => user.id === owner.id && user.role === "owner")).toBe(true);
    const second = await inviteMember(store, secrets, { email: "second@sightform.local", role: "owner", password: "second-owner-password" });
    expect(second.ok).toBe(true);
    expect((await removeMember(store, owner.id)).ok).toBe(true);
    expect(await store.users.get(owner.id)).toBeNull();
  });
});
