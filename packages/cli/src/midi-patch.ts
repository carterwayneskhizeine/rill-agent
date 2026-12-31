import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE = "@earendil-works/pi-roam";
const MARKER = ".rill-patch.json";

export function repositoryRoot() {
  return resolve(fileURLToPath(new URL("../../../", import.meta.url)));
}

/** Version-independent rules that add Rill discovery and `.pi` exclusions to any compatible release. */
export const DEFAULT_PATCH_ROOT = join(repositoryRoot(), "patches/pi-roam/adaptation");

type PatchReplacement = { before: string; after: string };

type PatchFile =
  | { path: string; action: "replacements"; replacements: PatchReplacement[] }
  | { path: string; action: "add"; source: string; sha256: string }
  | { path: string; action: "diff"; diff: string; sha256: string };

export type PatchManifest = {
  format: 1;
  package: string;
  reason?: string;
  files: PatchFile[];
};

export type StageMarker = {
  format: 1;
  package: string;
  version: string;
  manifest: string;
  files: { path: string; upstream?: string; patched: string }[];
};

export type AppliedPatch = {
  prefix: string;
  bin: string;
  entry: string;
  version: string;
  marker: StageMarker;
  manifest?: PatchManifest;
  rulesHash?: string;
};

export type RoamPatchStatus =
  | { state: "applied"; message: string }
  | { state: "not_applied"; message: string }
  | { state: "incompatible"; message: string };

export type PatchIssue = {
  kind: "layout" | "version" | "source" | "missing" | "hash" | "replacement" | "unexpected" | "rule";
  path: string;
  message: string;
  expected?: string;
  actual?: string;
};

function sha256(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}

function fileSha256(path: string) {
  return sha256(readFileSync(path));
}

function safeRelativePath(path: string): string[] {
  if (typeof path !== "string" || path === "" || path.startsWith("/") || path.includes("\\") || path.includes("\0")) {
    throw new Error(`Invalid adaptation file path: ${String(path)}`);
  }
  const parts = path.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) {
    throw new Error(`Invalid adaptation file path: ${path}`);
  }
  return parts;
}

function packageDir(prefix: string, pkg: string) {
  return join(prefix, "lib/node_modules", ...pkg.split("/"));
}

export function officialPrefix(home: string) {
  return join(home, ".local/share/rill-midi");
}

export function stagedPrefix(home: string) {
  return join(home, ".local/share/rill-midi-patched");
}

function readInstalledPackage(prefix: string) {
  const bin = join(prefix, "bin/pi-roam");
  if (!lstatSync(bin, { throwIfNoEntry: false })) {
    throw new Error(`Install ${PACKAGE} with npm install -g --prefix "${prefix}" ${PACKAGE}`);
  }
  const packageRoot = packageDir(prefix, PACKAGE);
  const entry = join(packageRoot, "dist/pi-roam.js");
  const info = lstatSync(prefix, { throwIfNoEntry: false });
  if (!info?.isDirectory() || realpathSync(prefix) !== resolve(prefix)) {
    throw new Error(`Unexpected Pi Roam installation at ${prefix}`);
  }
  if (realpathSync(dirname(bin)) !== dirname(bin) || realpathSync(bin) !== entry || !lstatSync(entry, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`Unexpected Pi Roam installation at ${bin}`);
  }
  let version: string | undefined;
  try {
    const packageJson = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as { version?: unknown };
    if (typeof packageJson.version === "string") version = packageJson.version;
  } catch {
    // Reported below.
  }
  if (!version) throw new Error(`Unexpected Pi Roam installation at ${prefix}`);
  return { bin, entry, packageRoot, version };
}

export function readPatchManifest(patchRoot = DEFAULT_PATCH_ROOT): { manifest: PatchManifest; bytes: Buffer; hash: string; root: string } {
  const root = resolve(patchRoot);
  const path = join(root, "rules.json");
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch {
    throw new Error(`Missing Pi Roam adaptation rules: ${path}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new Error(`Invalid Pi Roam adaptation rules: ${path}`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Invalid Pi Roam adaptation rules: ${path}`);
  }
  const record = parsed as Record<string, unknown>;
  if (record.format !== 1 || record.package !== PACKAGE) {
    throw new Error(`Invalid Pi Roam adaptation rules package or format: ${path}`);
  }
  if (record.reason !== undefined && typeof record.reason !== "string") {
    throw new Error(`Invalid Pi Roam adaptation reason: ${path}`);
  }
  if (!Array.isArray(record.files) || record.files.length === 0) {
    throw new Error(`Invalid Pi Roam adaptation rules files: ${path}`);
  }
  const seen = new Set<string>();
  const files = record.files.map((value, index): PatchFile => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new Error(`Invalid Pi Roam adaptation rule ${index}`);
    }
    const entry = value as Record<string, unknown>;
    const pathValue = entry.path;
    if (typeof pathValue !== "string") throw new Error(`Invalid Pi Roam adaptation file path at ${index}`);
    safeRelativePath(pathValue);
    if (seen.has(pathValue)) throw new Error(`Duplicate Pi Roam adaptation file path: ${pathValue}`);
    seen.add(pathValue);
    if (entry.action === "replacements") {
      if (!Array.isArray(entry.replacements) || entry.replacements.length === 0) {
        throw new Error(`Invalid replacements for adaptation file ${pathValue}`);
      }
      const replacements = entry.replacements.map((raw, replacementIndex): PatchReplacement => {
        if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
          throw new Error(`Invalid replacement ${replacementIndex} for adaptation file ${pathValue}`);
        }
        const item = raw as Record<string, unknown>;
        if (typeof item.before !== "string" || item.before === "" || typeof item.after !== "string" || item.after === "") {
          throw new Error(`Invalid replacement ${replacementIndex} for adaptation file ${pathValue}`);
        }
        return { before: item.before, after: item.after };
      });
      return { path: pathValue, action: "replacements", replacements };
    }
    if (entry.action === "add" || entry.action === "diff") {
      const key = entry.action === "add" ? "source" : "diff";
      const rel = entry[key];
      if (typeof rel !== "string") throw new Error(`Invalid adaptation ${key} for ${pathValue}`);
      safeRelativePath(rel);
      if (typeof entry.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(entry.sha256)) {
        throw new Error(`Invalid adaptation ${key} hash for ${pathValue}`);
      }
      const source = join(root, ...safeRelativePath(rel));
      const info = lstatSync(source, { throwIfNoEntry: false });
      if (!info?.isFile() || fileSha256(source) !== entry.sha256) {
        throw new Error(`Pi Roam adaptation ${key} does not match its rule: ${rel}`);
      }
      if (entry.action === "add") return { path: pathValue, action: "add", source: rel, sha256: entry.sha256 };
      return { path: pathValue, action: "diff", diff: rel, sha256: entry.sha256 };
    }
    throw new Error(`Invalid adaptation action for ${pathValue}`);
  });
  const manifest: PatchManifest = {
    format: 1,
    package: PACKAGE,
    ...(record.reason === undefined ? {} : { reason: record.reason as string }),
    files,
  };
  return { manifest, bytes, hash: sha256(bytes), root };
}

type DiffHunk = { oldStart: number; oldLines: string[]; newLines: string[] };

function parseUnifiedDiff(text: string): DiffHunk[] {
  const lines = text.split("\n");
  const hunks: DiffHunk[] = [];
  let index = 0;
  while (index < lines.length) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(lines[index]);
    index += 1;
    if (!header) continue;
    const oldStart = Number(header[1]);
    const oldLines: string[] = [];
    const newLines: string[] = [];
    while (index < lines.length && !lines[index].startsWith("@@")) {
      const line = lines[index];
      index += 1;
      if (line.startsWith("\\")) throw new Error("Unsupported no-newline marker in adaptation diff");
      if (line.startsWith(" ")) {
        oldLines.push(line.slice(1));
        newLines.push(line.slice(1));
      } else if (line.startsWith("-")) {
        oldLines.push(line.slice(1));
      } else if (line.startsWith("+")) {
        newLines.push(line.slice(1));
      } else if (line === "" && index === lines.length) {
        break;
      } else if (line === "---" || line === "+++" || line.startsWith("diff ")) {
        continue;
      } else if (line.startsWith("Index:") || line.startsWith("===")) {
        continue;
      } else {
        throw new Error(`Unexpected adaptation diff line: ${line.slice(0, 80)}`);
      }
    }
    if (!oldLines.length && !newLines.length) continue;
    if (oldLines.length) hunks.push({ oldStart, oldLines, newLines });
  }
  if (!hunks.length) throw new Error("Adaptation diff contains no hunks");
  return hunks;
}

/** Applies every hunk only when its exact old lines are present. Line shifts are allowed; changed context is not. */
function applyDiff(text: string, diffText: string) {
  const fileLines = text.split("\n");
  const hunks = parseUnifiedDiff(diffText);
  let delta = 0;
  let lastAppliedEnd = 0;
  for (const hunk of hunks) {
    const expected = hunk.oldStart - 1 + delta;
    const matchesAt = (start: number) => {
      if (start < 0 || start + hunk.oldLines.length > fileLines.length) return false;
      for (let offset = 0; offset < hunk.oldLines.length; offset += 1) {
        if (fileLines[start + offset] !== hunk.oldLines[offset]) return false;
      }
      return true;
    };
    let target: number | undefined;
    if (matchesAt(expected) && expected >= lastAppliedEnd) target = expected;
    if (target === undefined) {
      const matches: number[] = [];
      for (let start = lastAppliedEnd; start + hunk.oldLines.length <= fileLines.length; start += 1) {
        if (matchesAt(start)) matches.push(start);
      }
      if (matches.length === 1) target = matches[0];
      else if (matches.length > 1) throw new Error(`adaptation diff hunk at line ${hunk.oldStart} matches more than once`);
    }
    if (target === undefined) throw new Error(`adaptation diff hunk at line ${hunk.oldStart} does not match the release source`);
    fileLines.splice(target, hunk.oldLines.length, ...hunk.newLines);
    lastAppliedEnd = target + hunk.newLines.length;
    delta += hunk.newLines.length - hunk.oldLines.length;
  }
  return fileLines.join("\n");
}

function applyReplacement(text: string, replacement: PatchReplacement, index: number, path: string) {
  const occurrences = text.split(replacement.before).length - 1;
  if (occurrences !== 1) {
    throw new Error(`replacement ${index + 1} in ${path} matched ${occurrences} times instead of once`);
  }
  return text.replace(replacement.before, () => replacement.after);
}

function expectedMarker(manifest: PatchManifest, rulesHash: string, version: string, files: StageMarker["files"]): StageMarker {
  return { format: 1, package: manifest.package, version, manifest: rulesHash, files };
}

function verifyPatchedFiles(prefix: string, marker: StageMarker, label: string) {
  const packageRoot = packageDir(prefix, marker.package);
  for (const file of marker.files) {
    const relative = safeRelativePath(file.path);
    const target = join(packageRoot, ...relative);
    const info = lstatSync(target, { throwIfNoEntry: false });
    if (!info?.isFile()) throw new Error(`${label} is missing adapted file ${file.path}`);
    if (fileSha256(target) !== file.patched) {
      throw new Error(`${label} adapted file does not match its marker: ${file.path}`);
    }
  }
}

function readMarker(prefix: string): StageMarker {
  let marker: StageMarker;
  try {
    marker = JSON.parse(readFileSync(join(prefix, MARKER), "utf8")) as StageMarker;
  } catch {
    throw new Error(`Adapted Pi Roam installation has no valid marker at ${prefix}`);
  }
  if (
    typeof marker !== "object" || marker === null || marker.format !== 1 ||
    marker.package !== PACKAGE || typeof marker.version !== "string" ||
    typeof marker.manifest !== "string" || !/^[0-9a-f]{64}$/.test(marker.manifest) ||
    !Array.isArray(marker.files) || marker.files.length === 0
  ) {
    throw new Error(`Adapted Pi Roam installation has an invalid marker at ${prefix}`);
  }
  const seen = new Set<string>();
  for (const file of marker.files) {
    if (typeof file?.path !== "string" || typeof file.patched !== "string" || !/^[0-9a-f]{64}$/.test(file.patched)) {
      throw new Error(`Adapted Pi Roam marker has an invalid file entry at ${prefix}`);
    }
    safeRelativePath(file.path);
    if (seen.has(file.path)) throw new Error(`Adapted Pi Roam marker repeats ${file.path}`);
    seen.add(file.path);
  }
  return marker;
}

function verifyStagedPrefix(prefix: string, expectedVersion?: string) {
  if (!lstatSync(prefix, { throwIfNoEntry: false })) {
    throw new Error(`Adapted Pi Roam installation is not present at ${prefix}`);
  }
  const installed = readInstalledPackage(prefix);
  const marker = readMarker(prefix);
  if (marker.version !== installed.version) {
    throw new Error(`Adapted Pi Roam installation ${installed.version} does not match its ${marker.version} marker at ${prefix}`);
  }
  if (expectedVersion !== undefined && installed.version !== expectedVersion) {
    throw new Error(`Adapted Pi Roam installation is ${installed.version}, expected ${expectedVersion}`);
  }
  verifyPatchedFiles(prefix, marker, "Adapted Pi Roam installation");
  return { bin: installed.bin, entry: installed.entry, version: installed.version, marker };
}

/** Applies the version-independent adaptation rules to a separate copy of the official installation. */
export function applyRoamPatch(options: {
  home?: string;
  patchRoot?: string;
  officialPrefix?: string;
  targetPrefix?: string;
}): AppliedPatch {
  const official = options.officialPrefix ?? officialPrefix(options.home ?? "");
  const rules = readPatchManifest(options.patchRoot ? resolve(options.patchRoot) : DEFAULT_PATCH_ROOT);
  const installed = readInstalledPackage(official);
  const target = options.targetPrefix ?? stagedPrefix(options.home ?? "");
  const parent = dirname(target);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const existing = lstatSync(target, { throwIfNoEntry: false });
  if (existing && (!existing.isDirectory() || existing.isSymbolicLink())) {
    throw new Error(`Unsafe adapted Pi Roam location: ${target}`);
  }
  const temp = mkdtempSync(join(parent, ".rill-midi-patched-"));
  try {
    cpSync(official, temp, { recursive: true, verbatimSymlinks: true });
    const packageRoot = packageDir(temp, rules.manifest.package);
    if (realpathSync(packageRoot) !== packageRoot) throw new Error(`Unsafe adapted Pi Roam package: ${packageRoot}`);
    const markerFiles: StageMarker["files"] = [];
    for (const file of rules.manifest.files) {
      const relative = safeRelativePath(file.path);
      const dest = join(packageRoot, ...relative);
      const info = lstatSync(dest, { throwIfNoEntry: false });
      let upstreamHash: string | undefined;
      try {
        if (file.action === "add") {
          if (info) throw new Error(`the release already contains ${file.path}; review the adaptation rules`);
          mkdirSync(dirname(dest), { recursive: true });
          const source = join(rules.root, ...safeRelativePath(file.source));
          const bytes = readFileSync(source);
          if (sha256(bytes) !== file.sha256) throw new Error(`added file source changed: ${file.source}`);
          writeFileSync(dest, bytes, { mode: 0o644 });
        } else {
          if (!info?.isFile()) throw new Error(`the release does not contain ${file.path}`);
          const original = readFileSync(dest, "utf8");
          upstreamHash = sha256(Buffer.from(original, "utf8"));
          let next: string;
          if (file.action === "replacements") {
            next = original;
            for (const [index, replacement] of file.replacements.entries()) {
              next = applyReplacement(next, replacement, index, file.path);
            }
          } else {
            const diffPath = join(rules.root, ...safeRelativePath(file.diff));
            const diffBytes = readFileSync(diffPath);
            if (sha256(diffBytes) !== file.sha256) throw new Error(`diff source changed: ${file.diff}`);
            next = applyDiff(original, diffBytes.toString("utf8"));
          }
          writeFileSync(dest, next, { mode: 0o644 });
        }
      } catch (error) {
        throw new Error(`Adaptation for Pi Roam ${installed.version} failed at ${file.path}: ${(error as Error).message}`);
      }
      markerFiles.push({
        path: file.path,
        ...(upstreamHash === undefined ? {} : { upstream: upstreamHash }),
        patched: fileSha256(dest),
      });
    }
    const marker = expectedMarker(rules.manifest, rules.hash, installed.version, markerFiles);
    writeFileSync(join(temp, MARKER), JSON.stringify(marker, null, 2) + "\n", { mode: 0o600 });
    verifyStagedPrefix(temp, installed.version);
    let backup: string | undefined;
    if (existsSync(target)) {
      backup = `${target}.old-${process.pid}-${Date.now()}`;
      renameSync(target, backup);
    }
    try {
      renameSync(temp, target);
    } catch (error) {
      if (backup) renameSync(backup, target);
      throw error;
    }
    if (backup) rmSync(backup, { recursive: true, force: true });
    const verified = verifyStagedPrefix(target, installed.version);
    return {
      prefix: target,
      bin: verified.bin,
      entry: verified.entry,
      version: verified.version,
      marker: verified.marker,
      manifest: rules.manifest,
      rulesHash: rules.hash,
    };
  } catch (error) {
    if (existsSync(temp)) rmSync(temp, { recursive: true, force: true });
    throw error;
  }
}

/** Verifies that the official package has a valid staged adaptation matching its version and files. */
export function verifyRoamPatch(options: { home: string; patchRoot?: string }): AppliedPatch {
  const official = officialPrefix(options.home);
  const installed = readInstalledPackage(official);
  const staged = stagedPrefix(options.home);
  let result: ReturnType<typeof verifyStagedPrefix>;
  try {
    result = verifyStagedPrefix(staged, installed.version);
  } catch (error) {
    throw new Error(
      `Pi Roam ${installed.version} adaptation is not ready: ${(error as Error).message}. Run rill midi patch apply first`,
    );
  }
  return {
    prefix: staged,
    bin: result.bin,
    entry: result.entry,
    version: result.version,
    marker: result.marker,
  };
}

/** Reports whether the staged copy matches the current adaptation rules for the installed release. */
export function roamPatchStatus(options: { home: string; patchRoot?: string }): RoamPatchStatus {
  let installed: ReturnType<typeof readInstalledPackage>;
  let rules: ReturnType<typeof readPatchManifest>;
  try {
    installed = readInstalledPackage(officialPrefix(options.home));
    rules = readPatchManifest(options.patchRoot ? resolve(options.patchRoot) : DEFAULT_PATCH_ROOT);
  } catch (error) {
    return { state: "incompatible", message: (error as Error).message };
  }
  try {
    const staged = verifyStagedPrefix(stagedPrefix(options.home), installed.version);
    if (staged.marker.manifest !== rules.hash) {
      return {
        state: "not_applied",
        message: `${rules.manifest.package} ${installed.version}: staged adaptation does not match the current rules. Run rill midi patch apply`,
      };
    }
    return {
      state: "applied",
      message: `${rules.manifest.package} ${installed.version}: adaptation applied (${rules.manifest.files.length} rules, ${rules.hash.slice(0, 12)})`,
    };
  } catch (error) {
    return { state: "not_applied", message: `${(error as Error).message}. Run rill midi patch apply` };
  }
}

/** Reads the adaptation marker for version records and backup checks. */
export function readStageMarker(prefix: string): StageMarker | undefined {
  try {
    return readMarker(prefix);
  } catch {
    return undefined;
  }
}
