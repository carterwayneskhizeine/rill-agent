import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { RecordInput } from "./store.ts";

// Imported documents belong to the editor. Never send a model write to these paths.
export function topics(root: string, relative = ""): RecordInput[] {
  const dir = join(root, relative);
  if (!lstatSync(dir).isDirectory()) throw Error("Expected a knowledge directory");
  const rows: RecordInput[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const file = join(relative, entry.name);
    if (entry.isDirectory()) {
      rows.push(...topics(root, file));
      continue;
    }
    if (!entry.isFile() || !/\.md$/i.test(file)) continue;
    const path = join(root, file);
    const date = lstatSync(path).mtime.toISOString().slice(0, 10);
    const lines = readFileSync(path, "utf8").split(/\r?\n/);
    const headings: string[] = [];
    let ordinal = 0;
    let paragraph = "";
    let start = 0;
    function flush() {
      if (!paragraph) return;
      const id = "topic:" + createHash("sha256").update(JSON.stringify([file, ++ordinal])).digest("hex").slice(0, 24);
      const titles = headings.filter(Boolean);
      rows.push({
        id, file, title: titles[0], kind: "note", scope: "library", date, source: file + "#L" + start,
        headingLines: titles.length, text: [...titles, paragraph].join("\n"),
      });
      paragraph = "";
    }
    for (const [index, line] of lines.entries()) {
      const heading = /^(#{1,6})\s+(.+)$/.exec(line);
      if (!line.trim() || heading || /^\s*(?:[-*+]|\d+[.)])\s/.test(line)) flush();
      if (heading) {
        headings.length = heading[1].length - 1;
        headings.push(heading[2]);
      } else if (line.trim()) {
        if (!paragraph) start = index + 1;
        paragraph += (paragraph ? "\n" : "") + line;
      }
    }
    flush();
  }
  return rows;
}
