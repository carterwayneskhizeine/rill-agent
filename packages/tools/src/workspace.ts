import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, rename, unlink, type FileHandle } from "node:fs/promises";
import { isAbsolute, dirname } from "node:path";

const directory = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
const maxBytes = 8 * 1024 * 1024;

export function openWorkspace(path: string) {
  if (process.platform !== "linux") throw new Error("Workspace tools require Linux.");
  return open(path, directory);
}

// Resolve one component at a time against an open directory. Renaming a
// parent or swapping it for a symlink cannot redirect later operations.
export async function withFile<T>(root: FileHandle, path: string, createParents: boolean,
    signal: AbortSignal | undefined, use: (file: string) => Promise<T>): Promise<T> {
  const parts = path.split("/");
  const leaf = parts.pop();
  if (!path.isWellFormed() || isAbsolute(path) || path.startsWith("file://") || path.startsWith("~/") || path === "~" ||
       path.includes("\0") || !leaf || leaf === "." || leaf === ".." || parts.includes("..")) {
    throw new Error("Denied. Use a file path relative to the workspace without '..'.");
  }
  let dir = root;
  try {
    for (const part of parts) {
      if (!part || part === ".") continue;
      signal?.throwIfAborted();
      const next = "/proc/self/fd/" + dir.fd + "/" + part;
      if (createParents) {
        await mkdir(next).catch(error => { if (error.code !== "EEXIST") throw error; });
      }
      const child = await open(next, directory);
      if (dir !== root) await dir.close();
      dir = child;
    }
    signal?.throwIfAborted();
    return await use("/proc/self/fd/" + dir.fd + "/" + leaf);
  } catch (error) {
    // Keep host paths from filesystem errors out of provider requests.
    if (error instanceof Error && "code" in error) {
      if (error.code === "ENOENT") throw new Error("File or directory does not exist.");
      if (error.code === "ELOOP" || error.code === "ENOTDIR") throw new Error("Denied. Check path and links.");
      throw new Error("File operation failed. Check the path and permissions.");
    }
    throw error;
  } finally {
    if (dir !== root) await dir.close();
  }
}

function checkFile(info: { isFile(): boolean; nlink: number | bigint }) {
  if (!info.isFile() || Number(info.nlink) !== 1) throw new Error("Denied. Use a regular file without links.");
}

export async function readFile<T>(file: string, use: (handle: FileHandle, size: number) => Promise<T>) {
  checkFile(await lstat(file));
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    checkFile(info);
    return await use(handle, info.size);
  } finally {
    await handle.close();
  }
}

export async function readText(file: string, signal?: AbortSignal) {
  return readFile(file, async (handle, size) => {
    if (size > maxBytes) throw new Error("File exceeds the 8 MiB edit limit.");
    const data = await handle.readFile({ signal });
    if (data.includes(0)) throw new Error("Expected a UTF-8 text file.");
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
  });
}

export function checkText(content: string) {
  if (Buffer.byteLength(content) > maxBytes || content.includes("\0") || !content.isWellFormed()) {
    throw new Error("Expected UTF-8 text up to 8 MiB.");
  }
}

async function fileState(file: string) {
  const info = await lstat(file, { bigint: true }).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  if (info) checkFile(info);
  return info;
}

// Replace only after a complete write. Check the actual file before reporting success.
export async function writeText(file: string, content: string, signal?: AbortSignal, original?: string) {
  checkText(content);
  const info = await fileState(file);
  const temp = dirname(file) + "/.rill-" + randomUUID();
  signal?.throwIfAborted();
  const handle = await open(temp, "wx", 0o600);
  try {
    try {
      await handle.writeFile(content, { signal });
      if (info) await handle.chmod(Number(info.mode) & 0o777);
    } finally {
      await handle.close();
    }
    if (original !== undefined && await readText(file, signal) !== original) {
      throw new Error("File changed during edit. Read it again.");
    }
    const current = await fileState(file);
    if (info?.ino !== current?.ino || info?.ctimeNs !== current?.ctimeNs) {
      throw new Error("File changed during write. Read it again.");
    }
    signal?.throwIfAborted();
    await rename(temp, file);
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
  if (await readText(file, signal) !== content) throw new Error("Could not verify the written file.");
}
