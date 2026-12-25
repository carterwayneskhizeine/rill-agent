import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { RecordInput } from "../../src/memory/store.ts";

export function sandbox() {
  const root = mkdtempSync("/tmp/rill-memory-");
  for (const name of ["data", "work", "config", "sessions"]) mkdirSync(join(root, name));
  return {
    root, dir: join(root, "data"),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

export const note: RecordInput = {
  id: "layout", kind: "note", scope: "Atlas", date: "2026-03-02",
  source: "brief.md#layout", text: "Atlas 项目简历排版采用青藤样式。",
};
export const correction = {
  date: "2026-04-01", source: "review.md#layout", text: "Atlas 项目简历排版采用白桦样式。",
};
export const episode: RecordInput = {
  id: "export", kind: "episode", scope: "Atlas", date: "2026-03-05",
  source: "log.md#export", text: "Atlas 项目简历导出测试通过，编号 ZK745。",
};
export const unrelated: RecordInput = {
  id: "diary", kind: "note", scope: "Atlas", date: "2026-03-03",
  source: "diary.md#private", text: "私人代号 FERN678。",
};
export const otherProject: RecordInput = {
  ...note, id: "draft", scope: "Atlas2", source: "draft.md", text: "Atlas2 项目简历使用海棠样式。",
};
