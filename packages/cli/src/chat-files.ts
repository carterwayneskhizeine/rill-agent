import { createHash } from "node:crypto";
import { constants, lstatSync, mkdirSync, openSync, closeSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { SessionView } from "../../agent/src/session.ts";
import { runtimePaths } from "./runtime-path.ts";
import { displayFilter } from "./chat-view.ts";

function privateDirectory(name: string) {
  const path = join(dirname(runtimePaths().database), name);
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const info = lstatSync(path);
  if (!info.isDirectory() || info.uid !== process.getuid?.() || info.mode & 0o077) {
    throw new Error("Use a private directory without links under ~/.rill.");
  }
  return path;
}

export function projectTrust(path: string, enable?: boolean) {
  const canonical = realpathSync(path);
  if (canonical !== path) throw new Error("Workspace changed. Reopen chat.");
  const file = join(privateDirectory("trust"), createHash("sha256").update(path).digest("hex"));
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (info && (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || info.mode & 0o077)) {
    throw new Error("Invalid project trust record.");
  }
  if (enable === true && !info) writeFileSync(file, path, { flag: "wx", mode: 0o600 });
  if (enable === false && info) unlinkSync(file);
  return enable ?? !!info;
}

type Row = { role: string; time: number; tool?: string; text: string };

export function exportMarkdown(session: SessionView, rows: Row[], requested?: string) {
  const dir = privateDirectory("exports");
  const name = requested || `session-${session.id}-${Date.now()}.md`;
  const file = join(dir, basename(name));
  if ((name !== basename(name) && name !== file) || !/^[^.\/\\\p{Cc}][^\/\\\p{Cc}]*\.md$/u.test(basename(name))) {
    throw new Error("Choose a new .md filename inside ~/.rill/exports.");
  }
  const hide = displayFilter();
  const lines = [`# ${session.name ?? "Rill session"} · ${session.id}`, "", new Date().toISOString()];
  for (const row of rows) {
    if (!row.text) continue;
    lines.push("", `## ${row.tool ?? row.role} · ${new Date(row.time).toISOString()}`, "",
      row.text.replace(/^/gm, "    "));
  }
  const fd = openSync(file, constants.O_CREAT | constants.O_WRONLY | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try { writeFileSync(fd, hide(lines.join("\n") + "\n")); }
  finally { closeSync(fd); }
  return file;
}
