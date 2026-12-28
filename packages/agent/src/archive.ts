import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { hash, TaskStoreError } from "./task-evidence.ts";

const taskDirectory = () => join(homedir(), ".rill", "tasks");

export function archivedTasks() {
  const directory = taskDirectory();
  const stat = lstatSync(directory, { throwIfNoEntry: false });
  if (!stat) return [];
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || stat.mode & 0o077) {
    throw new TaskStoreError("Use a private legacy task directory with mode 700.", "refused");
  }
  return readdirSync(directory).sort().flatMap(name => /^[a-f0-9]{12}\.(jsonl|sqlite)$/.test(name)
    ? [{ id: name.slice(0, 12), file: join(directory, name), state: "legacy" as const }]
    : []);
}

export function rejectArchivedRequest(requestId: string) {
  for (const entry of archivedTasks()) {
    if (entry.file.endsWith(".sqlite")) {
      if (entry.id === hash(requestId).slice(0, 12)) {
        throw new TaskStoreError(`Archived task ${entry.id} already uses this request ID.`, "refused");
      }
      continue;
    }
    const fd = openSync(entry.file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || info.nlink !== 1 || info.mode & 0o077 || info.uid !== process.getuid?.()) {
        throw new Error("Use private legacy task files without links.");
      }
      const data = Buffer.alloc(Math.min(info.size, 16 * 1024 * 1024));
      const end = data.subarray(0, readSync(fd, data)).indexOf(10);
      if (end < 0) throw new Error("Incomplete legacy task header.");
      const header = JSON.parse(data.toString("utf8", 0, end));
      if (header.type !== "task" || typeof header.requestId !== "string") throw new Error("Invalid legacy task header.");
      if (header.requestId === requestId) {
        throw new TaskStoreError(`Archived task ${entry.id} already uses this request ID.`, "refused");
      }
    } finally { closeSync(fd); }
  }
}
