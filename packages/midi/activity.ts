import { COORDINATOR_REPORT_KIND } from "./coordinator.ts";

export type ActivitySummary = {
  readonly run?: string;
  readonly busy?: number;
  readonly answeredAt?: number;
  readonly main?: string;
};

export type ActivityMade = {
  readonly thing: string;
  readonly kind: string;
  readonly name: string;
};

export type ActivityReport = {
  readonly id?: number;
  readonly thread: string;
  readonly outcome: string;
  readonly text: string;
  readonly made: readonly ActivityMade[];
  /** The report message's timestamp in milliseconds, or 0 when the entry carries none. */
  readonly at: number;
};

export type ActivityStatusKind =
  | "waiting"
  | "working"
  | "pending"
  | "complete"
  | "failed"
  | "uncertain"
  | "stopped"
  | "idle";

export type ActivityStatus = {
  readonly kind: ActivityStatusKind;
  readonly label: string;
  readonly detail: string;
  readonly running: boolean;
  /** No verification fact exists in Coordinator, so this view never marks a result verified. */
  readonly verified: false;
};

export type ActivityThreadFacts = {
  readonly summary: ActivitySummary;
  readonly hasRequest: boolean;
  readonly report?: ActivityReport;
  /** The Coordinator reports could not be read, so an answer's report state is unknown. */
  readonly reportsUnavailable?: boolean;
  readonly touchedAt: number;
};

const STATUS_ORDER = ["waiting", "working", "failed", "uncertain", "pending", "complete", "stopped", "idle"] as const;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The Coordinator session id from a coordinated workspace's public row summary. */
export function coordinatedSessionOf(value: unknown): string | undefined {
  if (!record(value) || typeof value.session !== "string" || value.session === "") return undefined;
  return value.session;
}

/** The public session summary fields this view reads. */
export function summaryOf(value: unknown): ActivitySummary {
  if (!record(value)) return {};
  return {
    ...(typeof value.run === "string" ? { run: value.run } : {}),
    ...(typeof value.busy === "number" ? { busy: value.busy } : {}),
    ...(typeof value.answeredAt === "number" ? { answeredAt: value.answeredAt } : {}),
    ...(typeof value.main === "string" ? { main: value.main } : {}),
  };
}

function reportTime(entry: Record<string, unknown>): number {
  for (const key of ["at", "timestamp", "createdAt"]) {
    const value = entry[key];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  }
  if (!Array.isArray(entry.model)) return 0;
  let latest = 0;
  for (const message of entry.model) {
    if (!record(message)) continue;
    const timestamp = message.timestamp;
    if (typeof timestamp === "number" && Number.isFinite(timestamp) && timestamp > latest) latest = timestamp;
  }
  return latest;
}

/** One Coordinator report entry, or undefined for any other stored entry. */
export function reportOf(entry: unknown): ActivityReport | undefined {
  if (!record(entry) || entry.kind !== COORDINATOR_REPORT_KIND) return undefined;
  const stored = entry.data;
  if (!record(stored)) return undefined;
  // Roam stores a rendered entry's payload under `drawn`; accept a direct payload as well.
  const data = record(stored.drawn) ? stored.drawn : stored;
  if (typeof data.thread !== "string" || data.thread === "") return undefined;
  if (typeof data.outcome !== "string" || data.outcome === "") return undefined;
  const made: ActivityMade[] = [];
  if (Array.isArray(data.made)) {
    for (const item of data.made) {
      if (!record(item) || typeof item.thing !== "string" || typeof item.kind !== "string" || typeof item.name !== "string") continue;
      made.push({ thing: item.thing, kind: item.kind, name: item.name });
    }
  }
  const id = typeof entry.id === "number" ? entry.id : undefined;
  return {
    ...(id === undefined ? {} : { id }),
    thread: data.thread,
    outcome: data.outcome,
    text: typeof data.text === "string" ? data.text : "",
    made,
    at: reportTime(entry),
  };
}

/** The newest report for each thread from entries in descending order. */
export function reportsByThread(entries: readonly unknown[]): ReadonlyMap<string, ActivityReport> {
  const reports = new Map<string, ActivityReport>();
  for (const entry of entries) {
    const report = reportOf(entry);
    if (report !== undefined && !reports.has(report.thread)) reports.set(report.thread, report);
  }
  return reports;
}

function status(
  kind: ActivityStatusKind,
  label: string,
  detail: string,
  running = false,
): ActivityStatus {
  return { kind, label, detail, running, verified: false };
}

/** The Rill Activity label for a thread from Roam's public summary, requests, and Coordinator report entries. */
export function statusOfThread(facts: ActivityThreadFacts): ActivityStatus {
  const { summary, hasRequest, report, touchedAt } = facts;
  const running = summary.run === "busy" || (typeof summary.busy === "number" && summary.busy > 0);

  if (hasRequest) return status("waiting", "Waiting for you", "The worker is waiting for your answer.");
  if (running) return status("working", "In progress", "The worker is running.", true);
  if (summary.run === "stopped") return status("stopped", "Stopped", "The worker run stopped; its transcript and files remain.");
  if (summary.run === "failed") {
    return status("failed", "Failed — outcome uncertain", "The worker run failed; files or other effects may be incomplete.");
  }

  if (facts.reportsUnavailable === true && (summary.answeredAt ?? 0) > 0) {
    return status("pending", "Report pending or unavailable", "Coordinator reports cannot be read or delivered while its session is unavailable or archived.");
  }

  if (report !== undefined) {
    if (report.outcome === "stopped") {
      return status("stopped", "Stopped", "The worker run stopped; its transcript and files remain.");
    }
    if (report.outcome === "failed") {
      return status("failed", "Failed — outcome uncertain", "The worker run failed; files or other effects may be incomplete.");
    }
    if (report.outcome === "missed") {
      return status("uncertain", "Outcome uncertain", "Coordinator missed how a run ended; read the thread before treating it as done.");
    }
    if (report.outcome === "answered") {
      if (report.at > 0 && touchedAt > report.at) {
        return status("pending", "Report pending or missing", "The thread has newer activity than its latest report; that result is not in Coordinator chat yet.");
      }
      return status("complete", "Complete — reported, not verified", "The worker's report says it finished; no verification result is recorded.");
    }
    return status("uncertain", "Outcome uncertain", "Coordinator recorded an outcome this view cannot read; read the thread before treating it as done.");
  }

  if ((summary.answeredAt ?? 0) > 0) {
    return status("pending", "Report pending or missing", "The worker returned an answer; no report is in Coordinator chat yet.");
  }
  return status("idle", "Idle — no result yet", "No answer or report from this worker yet.");
}

/** Sort order for Activity rows: work needing attention first, then reported work, stopped and idle. */
export function activityRank(status: ActivityStatus): number {
  const rank = STATUS_ORDER.indexOf(status.kind);
  return rank === -1 ? STATUS_ORDER.length : rank;
}
