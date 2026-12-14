import { EventSchemas, Inngest } from "inngest";

type SightformEvents = {
  "agent/run.requested": { data: { runId: string } };
  "approval/decided": { data: { approvalId: string; runId: string; status: "approved" | "rejected" } };
};

export const inngest = new Inngest({
  id: "sightform",
  schemas: new EventSchemas().fromRecord<SightformEvents>(),
});
