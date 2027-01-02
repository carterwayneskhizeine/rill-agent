import assert from "node:assert/strict";
import test from "node:test";
import {
  buildFileTree, classifyMemoryLink, diffLines, diffModel, docTitle, fileName, filterFileTree, heatmapModel,
  isIndexPath, isRootPath, localDayKey, originOf, relativeTime, splitRatioForLeft, splitWidths,
  type DocLike,
} from "../../midi/memory-view.ts";

function localTime(year: number, month: number, day: number, hour = 12) {
  return new Date(year, month - 1, day, hour, 0, 0, 0).getTime();
}

test("localDayKey and relativeTime use the reader's local calendar day", () => {
  const at = localTime(2027, 1, 2, 9);
  assert.equal(localDayKey(at), "2027-01-02");
  const now = localTime(2027, 1, 2, 18);
  assert.equal(relativeTime(now - 30_000, now), "just now");
  assert.equal(relativeTime(now - 5 * 60_000, now), "5 minutes ago");
  assert.equal(relativeTime(now - 3 * 3_600_000, now), "3 hours ago");
  assert.equal(relativeTime(localTime(2027, 1, 1, 23), now), "yesterday");
  assert.equal(relativeTime(localTime(2026, 12, 26, 12), now), "7 days ago");
  assert.match(relativeTime(localTime(2026, 10, 5, 12), now), /Oct/u);
  assert.equal(originOf({ body: "Origin: Owner\nSummary: Edit" }), "Owner");
  assert.equal(originOf({ body: "Origin: Rill\nSummary: Summary" }), "Rill");
});

test("heatmapModel builds a Sunday-start 26-week local calendar with month and weekday labels", () => {
  const now = localTime(2026, 7, 15, 12);
  const inside = localTime(2026, 7, 15, 23);
  const before = localTime(2020, 1, 1, 12);
  const model = heatmapModel([
    { at: inside }, { at: inside + 60_000 }, { at: inside },
    { at: localTime(2026, 7, 14, 9) },
    { at: before },
  ], { now, weeks: 26 });
  assert.equal(model.weeks, 26);
  assert.equal(model.columns.length, 26);
  assert.ok(model.columns.every(column => column.length === 7));
  assert.equal(model.columns[0]![0]!.date.getDay(), 0);
  assert.equal(model.columns[0]![0]!.dayKey, localDayKey(model.start));
  assert.equal(model.end.getDay(), 6);
  assert.equal(model.total, 4, "commits before the six-month window are not counted");
  assert.equal(model.max, 3);
  assert.equal(model.columns.flat().find(cell => cell.dayKey === localDayKey(inside))!.count, 3);
  assert.equal(model.columns.flat().find(cell => cell.dayKey === localDayKey(inside))!.level, 4);
  assert.equal(model.columns.flat().find(cell => cell.dayKey === localDayKey(localTime(2026, 7, 14)))!.count, 1);
  assert.equal(model.columns.flat().find(cell => cell.dayKey === localDayKey(localTime(2026, 7, 16)))!.future, true);
  assert.equal(model.months[0]!.label, "Jan");
  assert.ok(model.months.some(month => month.label === "Jul"));
  assert.deepEqual(model.weekdays, [
    { row: 1, label: "Mon" },
    { row: 3, label: "Wed" },
    { row: 5, label: "Fri" },
  ]);
  const empty = heatmapModel([], { now, weeks: 26 });
  assert.equal(empty.total, 0);
  assert.equal(empty.max, 0);
  assert.ok(empty.columns.flat().every(cell => cell.level === 0));
});

test("classifyMemoryLink resolves relative, root and missing memory links", () => {
  const docs: DocLike[] = [
    { path: "human.md" }, { path: "work/rill.md" }, { path: "work/MEMORY.md" }, { path: "notes/a b.md" },
  ];
  assert.deepEqual(classifyMemoryLink("work/rill.md#team", "human.md", docs), { kind: "doc", path: "work/rill.md" });
  assert.deepEqual(classifyMemoryLink("../human.md", "work/rill.md", docs), { kind: "doc", path: "human.md" });
  assert.deepEqual(classifyMemoryLink("/work/rill", "human.md", docs), { kind: "doc", path: "work/rill.md" });
  assert.deepEqual(classifyMemoryLink("notes/a%20b", "human.md", docs), { kind: "doc", path: "notes/a b.md" });
  assert.deepEqual(classifyMemoryLink("work/", "human.md", docs), { kind: "doc", path: "work/MEMORY.md" });
  assert.deepEqual(classifyMemoryLink("missing.md", "human.md", docs), { kind: "missing", target: "missing.md" });
  assert.deepEqual(classifyMemoryLink("https://example.test/doc", "human.md", docs), { kind: "external", href: "https://example.test/doc" });
  assert.deepEqual(classifyMemoryLink("mailto:owner@example.test", "human.md", docs), { kind: "external", href: "mailto:owner@example.test" });
  assert.deepEqual(classifyMemoryLink("#section", "human.md", docs), { kind: "ignore" });
  assert.deepEqual(classifyMemoryLink("   ", "human.md", docs), { kind: "ignore" });
});

test("buildFileTree nests real folders and filterFileTree keeps matching paths", () => {
  const docs: DocLike[] = [
    { path: "human.md", core: true },
    { path: "work/plans/roadmap.md" }, { path: "work/3.md" }, { path: "work/MEMORY.md" },
    { path: "career/2.md" }, { path: "notes.md" },
  ];
  const tree = buildFileTree(docs);
  assert.deepEqual(tree.map(node => `${node.kind}:${node.name}`), ["dir:career", "dir:work", "file:notes.md"]);
  const work = tree.find(node => node.kind === "dir" && node.name === "work");
  assert.ok(work && work.kind === "dir");
  assert.deepEqual(work.children.map(node => node.kind === "dir" ? `${node.name}/` : node.name), ["plans/", "MEMORY.md", "3.md"]);
  const filtered = filterFileTree(tree, new Set(["work/plans/roadmap.md"]));
  assert.deepEqual(filtered, [{
    kind: "dir", name: "work", path: "work", children: [{
      kind: "dir", name: "plans", path: "work/plans", children: [{
        kind: "file", name: "roadmap.md", path: "work/plans/roadmap.md", doc: { path: "work/plans/roadmap.md" },
      }],
    }],
  }]);
  assert.equal(docTitle("work/plans/roadmap.md"), "work / plans / roadmap");
  assert.equal(fileName("work/MEMORY.md"), "MEMORY");
  assert.equal(isRootPath("human.md"), true);
  assert.equal(isRootPath("work/MEMORY.md"), false);
  assert.equal(isIndexPath("work/MEMORY.md"), true);
  assert.equal(isIndexPath("work/rill.md"), false);
});

test("diffModel numbers old and new lines, folds long unchanged runs and expands a fold", () => {
  const before = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o", "p"].join("\n");
  const after = before.replace("\ne\n", "\nE\n");
  const model = diffModel(before, after);
  assert.equal(model.additions, 1);
  assert.equal(model.deletions, 1);
  assert.equal(model.unchanged, 15);
  const folds = model.rows.filter(row => row.kind === "fold");
  assert.equal(folds.length, 2);
  assert.equal(folds[0]!.kind === "fold" && folds[0]!.count, 1);
  assert.equal(folds[1]!.kind === "fold" && folds[1]!.count, 8);
  const remove = model.rows.find(row => row.kind === "line" && row.line.type === "remove");
  const add = model.rows.find(row => row.kind === "line" && row.line.type === "add");
  assert.ok(remove && remove.kind === "line" && remove.line.oldLine === 5 && remove.line.newLine === null);
  assert.ok(add && add.kind === "line" && add.line.oldLine === null && add.line.newLine === 5);
  const next = model.rows.find(row => row.kind === "line" && row.line.text === "f");
  assert.ok(next && next.kind === "line" && next.line.oldLine === 6 && next.line.newLine === 6);
  const expanded = diffModel(before, after, { expanded: new Set([folds[0]!.kind === "fold" ? folds[0]!.start : 0]) });
  assert.ok(expanded.rows.some(row => row.kind === "line" && row.line.text === "a"));
  assert.equal(expanded.rows.filter(row => row.kind === "fold").length, 1);
  const secondFold = folds[1]!;
  const expandedSecond = diffModel(before, after, { expanded: new Set([secondFold.kind === "fold" ? secondFold.start : 0]) });
  assert.ok(expandedSecond.rows.some(row => row.kind === "line" && row.line.text === "p"));
});

test("diffModel handles added, removed, normalized and large files", () => {
  const added = diffModel(null, "one\r\ntwo\nthree");
  assert.equal(added.additions, 3);
  assert.equal(added.deletions, 0);
  assert.deepEqual(added.rows.filter(row => row.kind === "line").map(row => row.kind === "line" && row.line.newLine), [1, 2, 3]);
  const removed = diffModel("one\ntwo", null);
  assert.equal(removed.deletions, 2);
  assert.equal(removed.additions, 0);
  assert.equal(diffModel("", "").rows.length, 0);
  assert.deepEqual(diffLines(undefined, undefined), []);
  const truncated = diffModel("a\nb\nc\nd\ne", "a\nb\nc\nd\nE", { maxLines: 2 });
  assert.ok(truncated.truncated > 0);
  assert.ok(truncated.rows.some(row => row.kind === "truncated"));
  const left = Array.from({ length: 1300 }, (_, index) => `left ${index}`).join("\n");
  const right = Array.from({ length: 1300 }, (_, index) => `right ${index}`).join("\n");
  const largeLines = diffLines(left, right);
  assert.equal(largeLines.length, 2600);
  assert.equal(largeLines[0]!.type, "remove");
  assert.equal(largeLines[1300]!.type, "add");
  const large = diffModel(left, right);
  assert.equal(large.additions, 1300);
  assert.equal(large.deletions, 1300);
  assert.equal(large.truncated, 600);
});

test("splitWidths keeps both panels at their minimum and maps pixels back to a ratio", () => {
  const half = splitWidths(1000, 0.5);
  assert.deepEqual(half.widths, [494, 494]);
  assert.equal(half.gutter, 12);
  assert.equal(half.resizable, true);
  assert.deepEqual(splitWidths(1000, 0.01).widths, [260, 728]);
  assert.deepEqual(splitWidths(1000, 0.99).widths, [728, 260]);
  const small = splitWidths(400, 0.7);
  assert.equal(small.resizable, false);
  assert.deepEqual(small.widths, [194, 194]);
  const ratio = splitRatioForLeft(1012, 500);
  assert.equal(ratio, 0.5);
  assert.deepEqual(splitWidths(1012, ratio).widths, [500, 500]);
});
