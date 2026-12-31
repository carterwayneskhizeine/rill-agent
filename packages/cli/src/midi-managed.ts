import { lstatSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

export const ROAM_PACKAGE = "@earendil-works/pi-roam";
export const LEGACY_REGISTRY_FILE = ".rill-managed-plugins.json";
export const MIGRATED_LEGACY_REGISTRY_FILE = ".rill-managed-plugins.migrated.json";

type LegacyRecord = { id?: unknown; link?: unknown; source?: unknown; request?: unknown; pluginName?: unknown; version?: unknown };

/**
 * The old Rill-managed registry existed before Roam owned plugin sources. Once every recorded
 * source link exists in Roam's native plugin-sources directory, keep the file as migration evidence and stop
 * treating it as control state. A profile without native links keeps the old file untouched.
 */
export function migrateLegacyPluginRegistry(data: string) {
  const legacy = join(data, LEGACY_REGISTRY_FILE);
  const info = lstatSync(legacy, { throwIfNoEntry: false });
  if (!info?.isFile() || info.isSymbolicLink() || info.uid !== process.getuid!()) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(legacy, "utf8"));
  } catch {
    return false;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return false;
  const record = parsed as { format?: unknown; plugins?: unknown };
  if (record.format !== 1 || !Array.isArray(record.plugins)) return false;
  const sources = join(data, "plugin-sources");
  const present = (entry: unknown) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return false;
    const link = (entry as LegacyRecord).link;
    if (typeof link !== "string" || link === "" || link.includes("/") || link.includes("\\") || link === "." || link === "..") return false;
    return Boolean(lstatSync(join(sources, link), { throwIfNoEntry: false })?.isSymbolicLink());
  };
  if (!record.plugins.every(present)) return false;
  const migrated = join(data, MIGRATED_LEGACY_REGISTRY_FILE);
  try {
    if (lstatSync(migrated, { throwIfNoEntry: false })) rmSync(legacy, { force: true });
    else renameSync(legacy, migrated);
    return true;
  } catch {
    return false;
  }
}

export type PluginSourceLink = {
  name: string;
  path: string;
  target: string;
  internal: boolean;
};

export type InstalledPluginSource = PluginSourceLink & {
  packageDir: string;
  pluginNames: string[];
  missing: boolean;
};

/** Reads direct symbolic links in Roam's plugin-sources directory without following or editing them. */
export function readPluginSourceLinks(data: string): PluginSourceLink[] {
  const sources = join(data, "plugin-sources");
  const info = lstatSync(sources, { throwIfNoEntry: false });
  if (!info) return [];
  if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid!()) {
    throw new Error(`Unsafe Roam profile entry: ${sources}`);
  }
  const copies = join(data, "plugin-copies");
  const links: PluginSourceLink[] = [];
  for (const name of readdirSync(sources).sort()) {
    const path = join(sources, name);
    const entry = lstatSync(path);
    if (!entry.isSymbolicLink()) throw new Error(`Unsafe Roam profile entry: ${path}`);
    if (entry.uid !== process.getuid!()) throw new Error(`Unsafe Roam profile entry: ${path}`);
    let raw: string;
    try {
      raw = readlinkSync(path);
    } catch {
      throw new Error(`Unreadable Roam plugin source link: ${path}`);
    }
    if (!raw || raw.includes("\0")) throw new Error(`Unsafe Roam profile entry: ${path}`);
    const target = resolve(sources, raw);
    const rel = relative(copies, target);
    const internal = rel !== "" && !rel.startsWith("..") && !rel.startsWith(sep) && !rel.startsWith("/");
    links.push({ name, path, target, internal });
  }
  return links;
}

function pluginNamesIn(packageDir: string): string[] {
  const names: string[] = [];
  const addManifest = (path: string) => {
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (!info?.isFile() || info.isSymbolicLink()) return;
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as { name?: unknown };
      if (typeof parsed.name === "string" && parsed.name && !names.includes(parsed.name)) names.push(parsed.name);
    } catch {
      // Native plugin loading reports malformed manifests after startup.
    }
  };
  const view = (dir: string, depth: number) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "dist") continue;
      const path = join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (depth < 3) view(path, depth + 1);
        continue;
      }
      if (entry.name !== "plugin.json" || !entry.isFile()) continue;
      addManifest(path);
    }
  };
  const visit = (dir: string, depth: number) => {
    try {
      const parsed = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { chord?: { plugins?: unknown } };
      if (Array.isArray(parsed.chord?.plugins)) {
        for (const entry of parsed.chord.plugins) {
          if (typeof entry !== "string" || entry === "" || entry.includes("\0")) continue;
          const target = resolve(dir, entry);
          const rel = relative(packageDir, target);
          if (rel.startsWith("..") || rel.startsWith(sep) || rel.startsWith("/")) continue;
          addManifest(join(target, "plugin.json"));
        }
      }
    } catch {
      // A package without a readable package.json falls back to plugin.json scanning.
    }
    view(dir, depth);
  };
  visit(packageDir, 0);
  return names;
}

/** Lists the plugin repositories Roam has installed, including local folder sources, without private state reads. */
export function readInstalledPluginSources(data: string): InstalledPluginSource[] {
  return readPluginSourceLinks(data).map((link) => {
    const targetInfo = lstatSync(link.target, { throwIfNoEntry: false });
    const missing = !targetInfo?.isDirectory() || targetInfo.isSymbolicLink();
    return {
      ...link,
      packageDir: link.target,
      pluginNames: missing ? [] : pluginNamesIn(link.target),
      missing,
    };
  });
}
