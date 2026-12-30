import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { copyMidiPluginSource } from "../src/midi-plugin.ts";
import {
  activityRank,
  coordinatedSessionOf,
  reportOf,
  reportsByThread,
  statusOfThread,
  type ActivityReport,
} from "../../midi/activity.ts";
import { COORDINATOR_APP, COORDINATOR_REPORT_KIND, coordinatorInstalled } from "../../midi/coordinator.ts";

function report(outcome: string, at = 0): ActivityReport {
  return { thread: "thread-1", outcome, text: "a result", made: [], at };
}

test("Activity labels waiting, running, stopped, failed, idle and unverified outcomes", () => {
  const waiting = statusOfThread({ summary: { run: "busy", busy: 1 }, hasRequest: true, touchedAt: 10 });
  assert.equal(waiting.kind, "waiting");
  assert.equal(waiting.label, "Waiting for you");
  assert.equal(waiting.verified, false);

  const working = statusOfThread({ summary: { run: "busy", busy: 1 }, hasRequest: false, touchedAt: 10 });
  assert.equal(working.kind, "working");
  assert.equal(working.running, true);

  const stopped = statusOfThread({ summary: { run: "stopped" }, hasRequest: false, touchedAt: 10 });
  assert.equal(stopped.kind, "stopped");

  const failed = statusOfThread({ summary: { run: "failed" }, hasRequest: false, touchedAt: 10 });
  assert.equal(failed.kind, "failed");
  assert.match(failed.label, /outcome uncertain/i);
  assert.equal(failed.verified, false);

  const idle = statusOfThread({ summary: { run: "idle", answeredAt: 0 }, hasRequest: false, touchedAt: 10 });
  assert.equal(idle.kind, "idle");

  const complete = statusOfThread({
    summary: { run: "idle", answeredAt: 100 },
    hasRequest: false,
    report: report("answered", 200),
    touchedAt: 100,
  });
  assert.equal(complete.kind, "complete");
  assert.match(complete.label, /not verified/i);
  assert.equal(complete.verified, false);

  const missed = statusOfThread({
    summary: { run: "idle", answeredAt: 100 },
    hasRequest: false,
    report: report("missed", 200),
    touchedAt: 100,
  });
  assert.equal(missed.kind, "uncertain");
  assert.equal(missed.verified, false);

  const newerAnswer = statusOfThread({
    summary: { run: "idle", answeredAt: 300 },
    hasRequest: false,
    report: report("answered", 200),
    touchedAt: 300,
  });
  assert.equal(newerAnswer.kind, "pending");
  assert.match(newerAnswer.label, /pending|missing/i);

  const answeredWithoutReport = statusOfThread({
    summary: { run: "idle", answeredAt: 100 },
    hasRequest: false,
    touchedAt: 100,
  });
  assert.equal(answeredWithoutReport.kind, "pending");

  const archivedReports = statusOfThread({
    summary: { run: "idle", answeredAt: 100 },
    hasRequest: false,
    reportsUnavailable: true,
    touchedAt: 100,
  });
  assert.equal(archivedReports.kind, "pending");
  assert.match(archivedReports.label, /unavailable/i);
});

test("Activity orders work needing attention before reported and idle threads", () => {
  const waiting = statusOfThread({ summary: {}, hasRequest: true, touchedAt: 0 });
  const working = statusOfThread({ summary: { run: "busy" }, hasRequest: false, touchedAt: 0 });
  const complete = statusOfThread({ summary: {}, hasRequest: false, report: report("answered"), touchedAt: 0 });
  const idle = statusOfThread({ summary: {}, hasRequest: false, touchedAt: 0 });
  assert.ok(activityRank(waiting) < activityRank(working));
  assert.ok(activityRank(working) < activityRank(complete));
  assert.ok(activityRank(complete) < activityRank(idle));
});

test("Activity reads only public report entries and keeps the newest for each thread", () => {
  const entry = (id: number, thread: string, outcome: string, at: number) => ({
    id,
    kind: COORDINATOR_REPORT_KIND,
    data: { thread, outcome, text: `text ${id}`, made: [{ thing: `thing-${id}`, kind: "pi.markdown-documents.document", name: `doc ${id}` }] },
    model: [{ timestamp: at }],
  });
  const first = reportOf(entry(1, "thread-1", "answered", 1000));
  assert.deepEqual(first, {
    id: 1,
    thread: "thread-1",
    outcome: "answered",
    text: "text 1",
    made: [{ thing: "thing-1", kind: "pi.markdown-documents.document", name: "doc 1" }],
    at: 1000,
  });
  assert.equal(reportOf({ id: 2, kind: "pi.assistant", data: {} }), undefined);
  assert.equal(reportOf({ id: 3, kind: COORDINATOR_REPORT_KIND, data: { thread: "x", outcome: "missed" } })?.text, "");
  const drawn = reportOf({
    id: 4,
    kind: COORDINATOR_REPORT_KIND,
    data: { harness: "drawn", author: { kind: "plugin" }, drawn: { thread: "thread-4", outcome: "answered", text: "wrapped", made: [] } },
    model: [{ timestamp: 4000 }],
  });
  assert.equal(drawn?.thread, "thread-4");
  assert.equal(drawn?.text, "wrapped");
  assert.equal(drawn?.at, 4000);

  const reports = reportsByThread([
    entry(3, "thread-1", "failed", 3000),
    entry(2, "thread-2", "answered", 2000),
    entry(1, "thread-1", "answered", 1000),
  ]);
  assert.equal(reports.get("thread-1")?.id, 3);
  assert.equal(reports.get("thread-2")?.id, 2);
});

test("Activity reads the coordinator session from the public workspace summary", () => {
  assert.equal(coordinatedSessionOf({ session: "coordinator-session" }), "coordinator-session");
  assert.equal(coordinatedSessionOf({ session: "" }), undefined);
  assert.equal(coordinatedSessionOf(null), undefined);
});

test("the bundled plugin ships the Activity view and uses public interfaces only", t => {
  const target = mkdtempSync(join(tmpdir(), "rill-midi-activity-"));
  t.after(() => rmSync(target, { recursive: true, force: true }));
  copyMidiPluginSource(target);
  for (const name of ["activity.ts", "activity-view.tsx", "messages.ts"]) assert.ok(existsSync(join(target, name)));
  const web = readFileSync(join(target, "web.tsx"), "utf8");
  assert.match(web, /appView\(self/);
  assert.match(web, /data-midi-activity/);
  const view = readFileSync(join(target, "activity-view.tsx"), "utf8");
  assert.match(view, /from "@earendil-works\/pi-roam\/v1\/sessions"/);
  assert.doesNotMatch(view, /CoordinatorStore|sqlite|badlogic\.coordinator\.store/i);
  assert.equal(coordinatorInstalled({ byId: new Map([[COORDINATOR_APP, {}]]) }), true);
  assert.equal(coordinatorInstalled({ byId: new Map() }), false);
});
