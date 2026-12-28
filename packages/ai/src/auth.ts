import { randomUUID } from "node:crypto";
import {
  closeSync, constants, fchmodSync, fstatSync, fsyncSync, mkdirSync, openSync, readFileSync,
  realpathSync, renameSync, unlinkSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { lockSync } from "proper-lockfile";

const failure = "Cannot access ~/.rill/auth.json. Check ownership, permissions, file format and concurrent updates.";
type Keys = Map<string, unknown>;

export function checkWorkspace(path: string) {
  const directory = join(realpathSync(homedir()), ".rill");
  if (directory === path || directory.startsWith(path.endsWith(sep) ? path : path + sep) || path.startsWith(directory + sep)) {
    throw new Error("Keep ~/.rill outside the workspace.");
  }
}

function key(value: unknown) {
  return typeof value === "string" && /^[!-~]{1,8192}$/.test(value) ? value : undefined;
}

function load(path: string): Keys {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Map();
    throw error;
  }
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.uid !== process.getuid?.() || info.nlink !== 1 ||
        (info.mode & 0o777) !== 0o600 || info.size > 1024 * 1024) throw new Error(failure);
    const data = JSON.parse(readFileSync(fd, "utf8"));
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error(failure);
    return new Map(Object.entries(data));
  } finally {
    closeSync(fd);
  }
}

function replace(path: string, root: number, keys: Keys) {
  const data = JSON.stringify(Object.fromEntries(keys)) + "\n";
  if (Buffer.byteLength(data) > 1024 * 1024) throw new Error(failure);
  const temp = path + "." + randomUUID();
  const fd = openSync(temp, "wx", 0o600);
  try {
    writeFileSync(fd, data);
    fsyncSync(fd);
    renameSync(temp, path);
    fsyncSync(root);
  } catch (error) {
    try { unlinkSync(temp); } catch {}
    throw error;
  } finally {
    closeSync(fd);
  }
}

// Pin the directory for the whole read-modify-rename operation, including the lock.
function store(change?: (keys: Keys) => void): Keys {
  try {
    const home = homedir();
    if (realpathSync(home) !== home) throw new Error(failure);
    const dir = join(home, ".rill");
    if (change) mkdirSync(dir, { recursive: true, mode: 0o700 });
    let root;
    try {
      root = openSync(dir, constants.O_DIRECTORY | constants.O_NOFOLLOW | constants.O_RDONLY);
    } catch (error) {
      if (!change && (error as NodeJS.ErrnoException).code === "ENOENT") return new Map();
      throw error;
    }
    try {
      const info = fstatSync(root);
      if (info.uid !== process.getuid?.()) throw new Error(failure);
      const path = `/proc/self/fd/${root}/auth.json`;
      if (!change) {
        const keys = load(path);
        if (keys.size && (info.mode & 0o077)) throw new Error(failure);
        return keys;
      }
      fchmodSync(root, 0o700);
      const release = lockSync(path, { realpath: false });
      try {
        const keys = load(path);
        change(keys);
        replace(path, root, keys);
        return keys;
      } finally {
        release();
      }
    } finally {
      closeSync(root);
    }
  } catch {
    throw new Error(failure);
  }
}

export function updateKey(provider: string, value?: string) {
  if (value !== undefined && !key(value)) throw new Error("Enter a nonempty API key without spaces or control characters.");
  store(keys => {
    if (value === undefined) keys.delete(provider);
    else keys.set(provider, value);
  });
}

function resolveKey(provider: string, keys: Keys, launchKey?: string) {
  const variable = provider.toUpperCase().replace(/-/g, "_") + "_API_KEY";
  const local = key(keys.get(provider));
  const environment = key((launchKey ?? process.env[variable])?.trim());
  return { apiKey: local ?? environment, variable, source: local ? "local" : environment ? variable : undefined };
}

export function credential(provider: string, launchKey?: string) {
  return resolveKey(provider, store(), launchKey);
}

export function sources(providers: string[]) {
  const keys = store();
  const result = new Map<string, string>();
  for (const provider of providers) {
    const { source } = resolveKey(provider, keys);
    if (source) result.set(provider, source);
  }
  return result;
}

// Capture a display filter once per turn or replay, never read auth.json per token.
export function credentialFilter() {
  const values = Object.entries(process.env).flatMap(([name, value]) =>
    /(?:API_KEY|TOKEN|SECRET|PASSWORD)$/i.test(name) && value ? [value.trim()] : []);
  try {
    for (const value of store().values()) if (key(value)) values.push(String(value));
  } catch {
    // The provider lookup reports storage errors independently.
    return () => "[Cannot check local credentials]";
  }
  const secrets = [...new Set(values.filter(Boolean))].sort((a, b) => b.length - a.length);
  return (text: string) => {
    for (const secret of secrets) text = text.replaceAll(secret, "[hidden]");
    return text;
  };
}
