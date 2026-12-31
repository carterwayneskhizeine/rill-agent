import { opendir, type FileHandle } from "node:fs/promises";
import { fuzzyFilter } from "@earendil-works/pi-tui";
import { openWorkspace } from "../../tools/src/workspace.ts";

// Pi's fd search follows symlinks. Walk only through pinned directory handles.
export async function workspaceFiles(root: FileHandle, signal: AbortSignal) {
  const files: string[] = [];
  let remaining = 50000;
  async function visit(dir: FileHandle, prefix: string, depth: number) {
    const path = "/proc/self/fd/" + dir.fd;
    const entries = await opendir(path, { bufferSize: 128 });
    for await (const entry of entries) {
      if (signal.aborted || --remaining < 0) break;
      const name = entry.name;
      if (name.startsWith(".") || /[\p{Cc}\p{Cf}"\\]|^(node_modules|vendor|target|dist|id_rsa|id_ed25519)$|credential|secret|password|token|api[_-]?key|^auth\.json$|\.(pem|key|sqlite.*|db.*|p12)$/iu.test(name)) continue;
      if (entry.isFile()) files.push(prefix + name);
      else if (entry.isDirectory() && depth < 48) {
        const child = await openWorkspace(path + "/" + name).catch(() => undefined);
        if (!child) continue;
        try { await visit(child, prefix + name + "/", depth + 1); }
        catch { /* A directory disappeared or became unreadable. */ }
        finally { await child.close(); }
      }
    }
  }
  await visit(root, "", 0);
  return files;
}

export function fileSearch(root: FileHandle) {
  let cache: string[] | undefined;
  return async (before: string, signal: AbortSignal) => {
    const prefix = before.match(/(?:^|\s)(@(?:"[^"]*|[^\s"]*))$/u)?.[1];
    if (!prefix) return null;
    const query = prefix.slice(1).replace(/^"/, "");
    if (/^(?:~|\/|file:)|(?:^|\/)\.\.(?:\/|$)/.test(query)) return null;
    const files = cache ?? await workspaceFiles(root, signal).catch(() => []);
    if (signal.aborted) return null;
    cache = files;
    const items = fuzzyFilter(files, query, file => file).slice(0, 80).map(label => ({
      label, value: /\s/.test(label) ? `@"${label}"` : "@" + label,
    }));
    return items.length ? { prefix, items } : null;
  };
}
