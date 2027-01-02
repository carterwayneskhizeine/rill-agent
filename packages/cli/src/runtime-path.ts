import { existsSync, lstatSync, mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export function runtimePaths(create = true) {
  const directory = join(homedir(), ".rill");
  if (!create && !existsSync(directory)) {
    return {
      database: join(directory, "runtime.sqlite"),
      lock: join(directory, "runtime.lock"),
      socket: join(directory, "runtime.sock"),
    };
  }
  let parent = directory;
  while (!existsSync(parent) && dirname(parent) !== parent) parent = dirname(parent);
  if (realpathSync(parent) !== parent) throw new Error("Use a Rill directory without links.");
  if (create) mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = lstatSync(directory);
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || stat.mode & 0o077) {
    throw new Error("Use a private ~/.rill directory with mode 700.");
  }
  return {
    database: join(directory, "runtime.sqlite"),
    lock: join(directory, "runtime.lock"),
    socket: join(directory, "runtime.sock"),
  };
}
