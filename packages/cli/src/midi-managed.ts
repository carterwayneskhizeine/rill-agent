import { createHash } from "node:crypto";
import {
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

export const ROAM_PACKAGE = "@earendil-works/pi-roam";
export const MANAGED_REGISTRY_FILE = ".rill-managed-plugins.json";

export type SupportedPlugin = {
  id: string;
  pluginName: string;
  packageName: string;
  version: string;
  url: string;
  commit: string;
  license: string;
  peerRange: string;
  requires: readonly string[];
  dependencies: Readonly<Record<string, string>>;
};

export const SUPPORTED_PLUGINS: readonly SupportedPlugin[] = [
  {
    id: "coordinator",
    pluginName: "badlogic.coordinator",
    packageName: "badlogic-coordinator",
    version: "0.2.0",
    url: "https://github.com/badlogic/pi-roam-coordinator",
    commit: "88d1c893d393c38d6edfe4a3d3b209a8fb2a1213",
    license: "MIT",
    peerRange: "^1.12.0",
    requires: ["pi.harness", "pi.sessions", "pi.coding", "pi.transcript"],
    dependencies: {},
  },
];

export type ManagedPluginRecord = {
  id: string;
  pluginName: string;
  packageName: string;
  version: string;
  source: string;
  request: string;
  commit: string;
  url: string;
  license: string;
  link: string;
  copy: string;
  installedAt: string;
};

export type ManagedPluginRegistry = {
  format: 1;
  plugins: ManagedPluginRecord[];
};

const SOURCE_LINK_NAME = /^(?:npm|git|dir)-[a-z0-9-]*-[a-z2-7]{13}$/;
const COPY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const MAX_JSON_BYTES = 128 * 1024;
const MAX_TREE_ENTRIES = 100_000;
const MAX_TREE_BYTES = 256 * 1024 * 1024;

function unsafe(path: string, why: string): Error {
  return new Error(`Unsafe Roam profile entry: ${path} (${why})`);
}

export function pluginSourceKey(plugin: SupportedPlugin) {
  const url = new URL(plugin.url);
  const authority = `${url.hostname}${url.port ? `:${url.port}` : ""}`;
  return `git:${authority}${url.pathname.replace(/\/+$/, "").replace(/\.git$/, "")}`;
}

export function pluginRequest(plugin: SupportedPlugin) {
  return `git:${plugin.url}@${plugin.commit}`;
}

export function pluginInstallSource(plugin: SupportedPlugin) {
  return pluginRequest(plugin);
}

export function pluginLinkName(plugin: SupportedPlugin) {
  return roamSourceLinkName(pluginSourceKey(plugin));
}

function base32(bytes: Uint8Array) {
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  let out = "";
  let bits = 0;
  let value = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}

/** The source link name Pi Roam assigns to a source key. */
export function roamSourceLinkName(key: string) {
  const colon = key.indexOf(":");
  const kind = key.slice(0, colon);
  const last = key.slice(colon + 1).split(/[\\/]/).pop() ?? "";
  const slug = last.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 32).replace(/^-+|-+$/g, "");
  const hash = base32(createHash("sha256").update(key).digest()).slice(0, 13);
  return `${kind}-${slug}-${hash}`;
}

export function findSupportedPlugin(
  id: string,
  catalog: readonly SupportedPlugin[] = SUPPORTED_PLUGINS,
) {
  return catalog.find((entry) => entry.id === id);
}

export function catalogEntryForRecord(
  record: ManagedPluginRecord,
  catalog: readonly SupportedPlugin[] = SUPPORTED_PLUGINS,
) {
  return catalog.find((entry) =>
    entry.id === record.id &&
    entry.pluginName === record.pluginName &&
    entry.packageName === record.packageName &&
    entry.version === record.version &&
    pluginSourceKey(entry) === record.source &&
    pluginRequest(entry) === record.request &&
    entry.commit === record.commit &&
    entry.url === record.url &&
    entry.license === record.license &&
    pluginLinkName(entry) === record.link
  );
}

function checkOwnedFile(path: string, label: string): Buffer {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info || !info.isFile() || info.isSymbolicLink()) throw unsafe(path, `${label} is missing or not a regular file`);
  if (info.uid !== process.getuid!() || info.nlink !== 1) throw unsafe(path, `${label} has an unsafe owner or hard link`);
  if (info.size > MAX_JSON_BYTES) throw unsafe(path, `${label} is too large`);
  return readFileSync(path);
}

function checkCanonicalDirectory(path: string, label: string) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info || !info.isDirectory() || info.isSymbolicLink()) throw unsafe(path, `${label} is missing or not a directory`);
  if (info.uid !== process.getuid!()) throw unsafe(path, `${label} has an unsafe owner`);
  if (realpathSync(path) !== resolve(path)) throw unsafe(path, `${label} resolves through a link`);
}

function checkRelativeInside(root: string, target: string) {
  const rel = relative(root, target);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function checkPackageTree(root: string) {
  const seen = new Set<string>();
  let entries = 0;
  let bytes = 0;
  const visit = (dir: string) => {
    if (seen.has(dir)) throw unsafe(dir, "package directory repeats");
    seen.add(dir);
    for (const name of readdirSync(dir).sort()) {
      entries += 1;
      if (entries > MAX_TREE_ENTRIES) throw unsafe(root, "package tree is too large");
      if (name === ".pi") throw unsafe(join(dir, name), "forbidden .pi entry");
      const path = join(dir, name);
      const info = lstatSync(path);
      if (info.isSymbolicLink()) throw unsafe(path, "nested symbolic link");
      if (info.uid !== process.getuid!()) throw unsafe(path, "unsafe owner");
      if (info.isDirectory()) {
        visit(path);
      } else if (info.isFile()) {
        if (info.nlink !== 1) throw unsafe(path, "hard link");
        bytes += info.size;
        if (bytes > MAX_TREE_BYTES) throw unsafe(root, "package tree is too large");
      } else {
        throw unsafe(path, "special file");
      }
    }
  };
  visit(root);
}

function parseJsonFile(path: string, label: string): unknown {
  const bytes = checkOwnedFile(path, label);
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    throw unsafe(path, `${label} is not valid JSON`);
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringField(record: Record<string, unknown>, key: string, path: string) {
  const value = record[key];
  if (typeof value !== "string" || value.length === 0) throw unsafe(path, `registry field ${key} is invalid`);
  return value;
}

function parseRegistry(data: string, catalog: readonly SupportedPlugin[]): ManagedPluginRegistry {
  const path = join(data, MANAGED_REGISTRY_FILE);
  if (!lstatSync(path, { throwIfNoEntry: false })) return { format: 1, plugins: [] };
  const parsed = parseJsonFile(path, "managed plugin registry");
  if (!isObject(parsed) || parsed.format !== 1 || !Array.isArray(parsed.plugins)) {
    throw unsafe(path, "managed plugin registry format is invalid");
  }
  const plugins: ManagedPluginRecord[] = [];
  const ids = new Set<string>();
  const links = new Set<string>();
  const copies = new Set<string>();
  for (const raw of parsed.plugins) {
    if (!isObject(raw)) throw unsafe(path, "managed plugin entry is invalid");
    const record: ManagedPluginRecord = {
      id: stringField(raw, "id", path),
      pluginName: stringField(raw, "pluginName", path),
      packageName: stringField(raw, "packageName", path),
      version: stringField(raw, "version", path),
      source: stringField(raw, "source", path),
      request: stringField(raw, "request", path),
      commit: stringField(raw, "commit", path),
      url: stringField(raw, "url", path),
      license: stringField(raw, "license", path),
      link: stringField(raw, "link", path),
      copy: stringField(raw, "copy", path),
      installedAt: stringField(raw, "installedAt", path),
    };
    if (!/^[a-z0-9][a-z0-9-]*$/.test(record.id)) throw unsafe(path, `invalid plugin id ${record.id}`);
    if (!SOURCE_LINK_NAME.test(record.link)) throw unsafe(path, `invalid source link name ${record.link}`);
    if (!COPY_ID.test(record.copy)) throw unsafe(path, `invalid copy id ${record.copy}`);
    if (!COMMIT.test(record.commit)) throw unsafe(path, `invalid commit for ${record.id}`);
    if (!Number.isFinite(Date.parse(record.installedAt))) throw unsafe(path, `invalid install time for ${record.id}`);
    const entry = catalogEntryForRecord(record, catalog);
    if (!entry) throw unsafe(path, `${record.id} ${record.version} is not in the supported plugin list`);
    if (ids.has(record.id) || links.has(record.link) || copies.has(record.copy)) {
      throw unsafe(path, `duplicate managed plugin ${record.id}`);
    }
    ids.add(record.id);
    links.add(record.link);
    copies.add(record.copy);
    plugins.push(record);
  }
  return { format: 1, plugins };
}

export function readManagedPluginRegistry(
  data: string,
  catalog: readonly SupportedPlugin[] = SUPPORTED_PLUGINS,
) {
  return parseRegistry(data, catalog);
}

export function writeManagedPluginRegistry(data: string, registry: ManagedPluginRegistry) {
  const path = join(data, MANAGED_REGISTRY_FILE);
  const temp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(temp, JSON.stringify(registry, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  try {
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

function validateLinkTarget(data: string, link: string, copyId: string) {
  const sources = join(data, "plugin-sources");
  const copies = join(data, "plugin-copies");
  const path = join(sources, link);
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info?.isSymbolicLink()) throw unsafe(path, "managed plugin source is not a symbolic link");
  if (info.uid !== process.getuid!()) throw unsafe(path, "managed plugin source has an unsafe owner");
  const raw = readlinkSync(path);
  const resolved = resolve(sources, raw);
  const expected = join(copies, copyId, "package");
  if (resolved !== expected || !checkRelativeInside(copies, resolved)) {
    throw unsafe(path, "source link escapes or does not point at its registered plugin copy");
  }
  const parts = relative(copies, resolved).split(sep);
  if (parts.length !== 2 || parts[0] !== copyId || parts[1] !== "package") {
    throw unsafe(path, "source link does not name a plugin copy package");
  }
  let real: string;
  try {
    real = realpathSync(resolved);
  } catch {
    throw unsafe(path, "source link is dangling");
  }
  if (real !== resolved) throw unsafe(path, "source link resolves through another path");
  const targetInfo = lstatSync(resolved);
  if (!targetInfo.isDirectory() || targetInfo.isSymbolicLink()) throw unsafe(resolved, "plugin copy package is not a directory");
  return resolved;
}

function validateCopyPackage(data: string, copyId: string, entry?: SupportedPlugin) {
  const copies = join(data, "plugin-copies");
  const copyDir = join(copies, copyId);
  checkCanonicalDirectory(copyDir, "plugin copy");
  const marker = parseJsonFile(join(copyDir, ".pi-roam-copy"), "Pi Roam copy marker");
  if (!isObject(marker) || typeof marker.source !== "string" || !marker.source.startsWith("git:")) {
    throw unsafe(join(copyDir, ".pi-roam-copy"), "copy marker is invalid");
  }
  if (entry && marker.source !== pluginSourceKey(entry)) {
    throw unsafe(join(copyDir, ".pi-roam-copy"), "copy marker names another source");
  }
  const record = parseJsonFile(join(copyDir, "copy.json"), "Pi Roam copy record");
  if (!isObject(record) || !isObject(record.artifact) || !isObject(record.artifact.ref)) {
    throw unsafe(join(copyDir, "copy.json"), "copy record is invalid");
  }
  if (record.source !== marker.source || typeof record.request !== "string") {
    throw unsafe(join(copyDir, "copy.json"), "copy record does not match its marker");
  }
  const artifact = record.artifact;
  const ref = artifact.ref;
  if (
    artifact.kind !== "git" ||
    typeof artifact.url !== "string" ||
    !isObject(ref) ||
    ref.kind !== "commit" ||
    typeof artifact.commit !== "string" ||
    !COMMIT.test(artifact.commit) ||
    record.deps !== "installed" ||
    record.provisional !== false ||
    record.loadFailed !== false
  ) {
    throw unsafe(join(copyDir, "copy.json"), "copy record does not hold an installed git commit");
  }
  const packageDir = join(copyDir, "package");
  checkCanonicalDirectory(packageDir, "plugin copy package");
  checkPackageTree(packageDir);
  if (!entry) return packageDir;
  if (record.source !== pluginSourceKey(entry) || record.request !== pluginRequest(entry) || artifact.url !== entry.url || artifact.commit !== entry.commit) {
    throw unsafe(join(copyDir, "copy.json"), "copy record does not match the registered source and commit");
  }
  const manifest = parseJsonFile(join(packageDir, "plugin.json"), "plugin.json");
  if (
    !isObject(manifest) ||
    manifest.name !== entry.pluginName ||
    manifest.version !== entry.version ||
    !Array.isArray(manifest.requires) ||
    manifest.requires.length !== entry.requires.length ||
    manifest.requires.some((value, index) => value !== entry.requires[index])
  ) {
    throw unsafe(join(packageDir, "plugin.json"), "plugin.json does not match the registered plugin");
  }
  const pkg = parseJsonFile(join(packageDir, "package.json"), "package.json");
  if (
    !isObject(pkg) ||
    pkg.name !== entry.packageName ||
    pkg.version !== entry.version ||
    pkg.license !== entry.license ||
    !isObject(pkg.peerDependencies) ||
    pkg.peerDependencies[ROAM_PACKAGE] !== entry.peerRange
  ) {
    throw unsafe(join(packageDir, "package.json"), "package.json does not match the registered plugin");
  }
  const runtime = isObject(pkg.dependencies) ? pkg.dependencies : {};
  const optional = isObject(pkg.optionalDependencies) ? pkg.optionalDependencies : {};
  const expectedRuntime = Object.entries(entry.dependencies);
  if (
    Object.keys(runtime).length !== expectedRuntime.length ||
    expectedRuntime.some(([name, spec]) => runtime[name] !== spec) ||
    Object.keys(optional).length !== 0
  ) {
    throw unsafe(join(packageDir, "package.json"), "runtime dependencies do not match the supported plugin");
  }
  const licenseBytes = checkOwnedFile(join(packageDir, "LICENSE"), "license file");
  if (licenseBytes.toString("utf8").trim().length === 0) throw unsafe(join(packageDir, "LICENSE"), "license file is empty");
  return packageDir;
}

export type ValidatedManagedPlugins = {
  registry: ManagedPluginRegistry;
  entries: { record: ManagedPluginRecord; catalog: SupportedPlugin; packageDir: string }[];
};

export function validateManagedPluginState(
  data: string,
  catalog: readonly SupportedPlugin[] = SUPPORTED_PLUGINS,
): ValidatedManagedPlugins {
  const registry = parseRegistry(data, catalog);
  const sources = join(data, "plugin-sources");
  const copies = join(data, "plugin-copies");
  const hasSources = Boolean(lstatSync(sources, { throwIfNoEntry: false }));
  const hasCopies = Boolean(lstatSync(copies, { throwIfNoEntry: false }));
  if (hasSources) checkCanonicalDirectory(sources, "plugin sources");
  if (hasCopies) checkCanonicalDirectory(copies, "plugin copies");
  if (!hasSources && registry.plugins.length > 0) throw unsafe(sources, "managed plugin source links are missing");
  if (!hasCopies && registry.plugins.length > 0) throw unsafe(copies, "managed plugin copies are missing");

  const presentLinks = new Set<string>();
  if (hasSources) {
    for (const name of readdirSync(sources).sort()) {
      const path = join(sources, name);
      if (!lstatSync(path).isSymbolicLink()) throw unsafe(path, "entry in plugin-sources is not a symbolic link");
      if (!SOURCE_LINK_NAME.test(name)) throw unsafe(path, "entry is not a Pi Roam source link");
      presentLinks.add(name);
    }
  }
  const registeredLinks = new Set(registry.plugins.map((record) => record.link));
  for (const link of presentLinks) {
    if (!registeredLinks.has(link)) throw unsafe(join(sources, link), "unregistered plugin source link");
  }

  const allCopies = new Set<string>();
  if (hasCopies) {
    for (const name of readdirSync(copies).sort()) {
      const path = join(copies, name);
      if (!COPY_ID.test(name)) throw unsafe(path, "entry in plugin-copies is not a Pi Roam copy");
      allCopies.add(name);
    }
  }
  for (const record of registry.plugins) {
    if (!presentLinks.has(record.link)) throw unsafe(join(sources, record.link), "registered plugin source link is missing");
    if (!allCopies.has(record.copy)) throw unsafe(join(copies, record.copy), "registered plugin copy is missing");
  }

  const entries: ValidatedManagedPlugins["entries"] = [];
  const validatedCopy = new Set<string>();
  for (const record of registry.plugins) {
    const catalogEntry = catalogEntryForRecord(record, catalog);
    if (!catalogEntry) throw unsafe(join(data, MANAGED_REGISTRY_FILE), `${record.id} is not supported`);
    validateLinkTarget(data, record.link, record.copy);
    const packageDir = validateCopyPackage(data, record.copy, catalogEntry);
    validatedCopy.add(record.copy);
    entries.push({ record, catalog: catalogEntry, packageDir });
  }
  for (const copyId of allCopies) {
    if (validatedCopy.has(copyId)) continue;
    validateCopyPackage(data, copyId);
  }
  return { registry, entries };
}

/** Reads the installed native copy for a supported plugin after a native install or update. */
export function readNativePluginRecord(
  data: string,
  plugin: SupportedPlugin,
  catalog: readonly SupportedPlugin[] = SUPPORTED_PLUGINS,
): ManagedPluginRecord {
  const sources = join(data, "plugin-sources");
  const copies = join(data, "plugin-copies");
  checkCanonicalDirectory(sources, "plugin sources");
  checkCanonicalDirectory(copies, "plugin copies");
  const link = pluginLinkName(plugin);
  const linkPath = join(sources, link);
  const info = lstatSync(linkPath, { throwIfNoEntry: false });
  if (!info?.isSymbolicLink()) throw unsafe(linkPath, "native plugin source link is missing");
  const raw = readlinkSync(linkPath);
  const target = resolve(sources, raw);
  if (!checkRelativeInside(copies, target)) throw unsafe(linkPath, "native plugin source link escapes plugin-copies");
  const parts = relative(copies, target).split(sep);
  if (parts.length !== 2 || !COPY_ID.test(parts[0]) || parts[1] !== "package") {
    throw unsafe(linkPath, "native plugin source link does not point at a copy package");
  }
  const copyId = parts[0];
  validateLinkTarget(data, link, copyId);
  validateCopyPackage(data, copyId, plugin);
  const copyRecord = parseJsonFile(join(copies, copyId, "copy.json"), "Pi Roam copy record") as Record<string, unknown>;
  const record: ManagedPluginRecord = {
    id: plugin.id,
    pluginName: plugin.pluginName,
    packageName: plugin.packageName,
    version: plugin.version,
    source: pluginSourceKey(plugin),
    request: String(copyRecord.request),
    commit: plugin.commit,
    url: plugin.url,
    license: plugin.license,
    link,
    copy: copyId,
    installedAt: new Date().toISOString(),
  };
  if (!catalogEntryForRecord(record, catalog)) throw unsafe(join(data, MANAGED_REGISTRY_FILE), "native plugin record does not match the supported list");
  return record;
}

export function managedPluginPackageDir(data: string, record: ManagedPluginRecord) {
  return join(data, "plugin-copies", record.copy, "package");
}

export function managedLinkPath(data: string, record: ManagedPluginRecord) {
  return join(data, "plugin-sources", record.link);
}
