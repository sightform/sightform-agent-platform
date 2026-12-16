export interface CompactJob {
  title: string;
  location: string;
  url: string;
  date: string;
}

/** Greenhouse jobs[], Lever postings, or Ashby jobs, reduced to the fields a scout needs. */
export function compactJobList(value: unknown): CompactJob[] | null {
  const rows = jobRows(value);
  if (!rows || !rows.some(isAtsJob)) return null;
  return rows.map(projectJob).filter((job) => job.title || job.url);
}

/**
 * Complete job objects from a body that may be cut mid-array.
 * A job that was sliced through its description is skipped. Earlier jobs remain.
 */
export function extractCompleteJobs(text: string): CompactJob[] {
  const jobs: CompactJob[] = [];
  const starts: number[] = [];
  let inString = false;
  let escape = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (inString) {
      if (escape) {
        escape = false;
        continue;
      }
      if (char === "\\") {
        escape = true;
        continue;
      }
      if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === "{") {
      starts.push(i);
      continue;
    }
    if (char !== "}" || starts.length === 0) continue;
    const start = starts.pop();
    if (start === undefined) continue;
    const slice = text.slice(start, i + 1);
    if (!slice.includes("absolute_url") && !slice.includes("hostedUrl") && !slice.includes("jobUrl")) continue;
    try {
      const value = JSON.parse(slice) as unknown;
      if (!isRecord(value) || !isAtsJob(value)) continue;
      const job = projectJob(value);
      if (job.title || job.url) jobs.push(job);
    } catch {
      // A brace inside an unescaped string. The next complete object is still ahead.
    }
  }
  return jobs;
}

export function salvageJson(text: string): unknown | null {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    const end = text.lastIndexOf("}");
    if (end < 0) return null;
    const sliced = text.slice(0, end + 1);
    for (const suffix of ["]}", "]}", "]", "}", "]}}", "}}"]) {
      try {
        return JSON.parse(sliced + suffix) as unknown;
      } catch {
        // The cut landed inside a job. Try the next closing shape.
      }
    }
    return null;
  }
}

function jobRows(value: unknown): Record<string, unknown>[] | null {
  if (Array.isArray(value)) return value.filter(isRecord);
  if (isRecord(value) && Array.isArray(value.jobs)) return value.jobs.filter(isRecord);
  return null;
}

function isAtsJob(row: Record<string, unknown>): boolean {
  return typeof row.absolute_url === "string" || typeof row.hostedUrl === "string" || typeof row.jobUrl === "string";
}

function projectJob(row: Record<string, unknown>): CompactJob {
  return {
    title: text(row.title) || text(row.text),
    location: locationOf(row),
    url: text(row.absolute_url) || text(row.hostedUrl) || text(row.jobUrl),
    date: dateOf(row),
  };
}

function locationOf(row: Record<string, unknown>): string {
  if (typeof row.location === "string") return row.location;
  if (isRecord(row.location) && typeof row.location.name === "string") return row.location.name;
  if (isRecord(row.categories) && typeof row.categories.location === "string") return row.categories.location;
  return "";
}

function dateOf(row: Record<string, unknown>): string {
  const direct = text(row.updated_at) || text(row.updatedAt) || text(row.publishedDate) || text(row.publishedAt);
  if (direct) return direct;
  if (typeof row.createdAt === "number") return new Date(row.createdAt).toISOString();
  return text(row.createdAt);
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
