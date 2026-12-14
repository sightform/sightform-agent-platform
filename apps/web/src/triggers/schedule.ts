import type { RunEngine } from "@/seams/engine";
import type { Store } from "@/seams/store";

const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export interface ZonedParts {
  minute: number;
  hour: number;
  day: number;
  month: number;
  dow: number;
}

export function zonedParts(date: Date, timeZone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    weekday: "short",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(date);
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const hour = Number(value("hour") === "24" ? "0" : value("hour"));
  return {
    minute: Number(value("minute")),
    hour,
    day: Number(value("day")),
    month: Number(value("month")),
    dow: WEEKDAY[value("weekday")] ?? 0,
  };
}

export function minuteKey(date: Date, timeZone: string): string {
  const parts = zonedParts(date, timeZone);
  return `${parts.month}-${parts.day}-${parts.hour}-${parts.minute}`;
}

function fieldMatches(field: string, value: number): boolean {
  if (field === "*") return true;
  return field.split(",").every((part) => part !== "") && field.split(",").some((part) => Number(part) === value);
}

/** Five fields: minute hour day month weekday. Stars or numbers only. */
export function cronMatches(cron: string, date: Date, timeZone: string): boolean {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  if (fields.some((field) => !/^(\*|\d{1,2})(,\d{1,2})*$/.test(field))) return false;
  let parts: ZonedParts;
  try {
    parts = zonedParts(date, timeZone);
  } catch {
    return false;
  }
  const [minute, hour, day, month, dow] = fields;
  return (
    fieldMatches(minute!, parts.minute) &&
    fieldMatches(hour!, parts.hour) &&
    fieldMatches(day!, parts.day) &&
    fieldMatches(month!, parts.month) &&
    fieldMatches(dow!, parts.dow)
  );
}

export function cronValid(cron: string): boolean {
  return cronMatches(cron, new Date("2026-01-01T00:00:00Z"), "UTC") || /^(\*|\d{1,2})(,\d{1,2})*(\s+(\*|\d{1,2})(,\d{1,2})*){4}$/.test(cron.trim());
}

/** Create one scheduled run per matching minute. A second tick in that minute does nothing. */
export async function tickSchedules(store: Store, engine: Pick<RunEngine, "enqueue">, now = new Date()): Promise<string[]> {
  const org = await store.org.get();
  if (org?.paused) return [];
  const created: string[] = [];
  for (const agent of await store.agents.list()) {
    if (agent.status !== "active") continue;
    const published = agent.publishedVersionId ? await store.versions.get(agent.publishedVersionId) : null;
    const triggers = published?.triggers ?? agent.triggers;
    const schedule = triggers.find((trigger) => trigger.kind === "schedule");
    if (!schedule || schedule.kind !== "schedule") continue;
    if (!cronMatches(schedule.cron, now, schedule.tz)) continue;
    const key = minuteKey(now, schedule.tz);
    const runs = await store.runs.list(agent.id);
    const fired = runs.some((run) => run.trigger === "schedule" && minuteKey(run.startedAt, schedule.tz) === key);
    if (fired) continue;
    const run = await store.runs.create({
      agentId: agent.id,
      agentVersion: published?.version ?? agent.version,
      agentVersionId: published?.id ?? agent.publishedVersionId,
      trigger: "schedule",
      input: schedule.input?.trim() || "Scheduled run.",
    });
    await store.runs.update(run.id, { startedAt: now });
    await engine.enqueue(run.id);
    created.push(run.id);
  }
  return created;
}
