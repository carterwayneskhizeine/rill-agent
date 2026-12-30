import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

const PACKAGE = "@earendil-works/pi-roam";
const MARKER = ".rill-patch.json";

export function repositoryRoot() {
  return resolve(fileURLToPath(new URL("../../../", import.meta.url)));
}

export const DEFAULT_PATCH_ROOT = join(repositoryRoot(), "patches/pi-roam/1.12.0");

type PatchReplacement = { before: string; after: string };

type PatchFile = {
  path: string;
  upstream: string | null;
  patched: string;
  replacements?: PatchReplacement[];
};

export type PatchManifest = {
  package: string;
  version: string;
  reason?: string;
  files: PatchFile[];
};

type StageMarker = {
  format: 1;
  package: string;
  version: string;
  manifest: string;
  files: { path: string; patched: string }[];
};

export type AppliedPatch = {
  prefix: string;
  bin: string;
  entry: string;
  manifest: PatchManifest;
};

export type RoamPatchStatus =
  | { state: "applied"; message: string }
  | { state: "not_applied"; message: string }
  | { state: "incompatible"; message: string };

export type PatchIssue = {
  kind: "layout" | "version" | "source" | "missing" | "hash" | "replacement" | "unexpected";
  path: string;
  message: string;
  expected?: string;
  actual?: string;
};

export type PatchCompatibility = {
  ok: boolean;
  issues: PatchIssue[];
};

function sha256(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}

function fileSha256(path: string) {
  return sha256(readFileSync(path));
}

function safeRelativePath(path: string): string[] {
  if (typeof path !== "string" || path === "" || path.startsWith("/") || path.includes("\\") || path.includes("\0")) {
    throw new Error(`Invalid patch file path: ${String(path)}`);
  }
  const parts = path.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) {
    throw new Error(`Invalid patch file path: ${path}`);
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

export function patchRootForVersion(version: string, root = repositoryRoot()) {
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`Invalid Pi Roam release version: ${String(version)}`);
  }
  return join(root, "patches/pi-roam", version);
}

export function availablePatchVersions(root = repositoryRoot()) {
  const base = join(root, "patches/pi-roam");
  if (!lstatSync(base, { throwIfNoEntry: false })?.isDirectory()) return [];
  return readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

function readInstalledVersion(prefix: string) {
  const bin = join(prefix, "bin/pi-roam");
  if (!lstatSync(bin, { throwIfNoEntry: false })) {
    throw new Error(`Install ${PACKAGE} with npm install -g --prefix "${prefix}" ${PACKAGE}`);
  }
  const packageRoot = packageDir(prefix, PACKAGE);
  try {
    const packageJson = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as { version?: unknown };
    if (typeof packageJson.version === "string") return packageJson.version;
  } catch {
    // Reported as an unexpected installation below.
  }
  throw new Error(`Unexpected Pi Roam installation at ${prefix}`);
}

/** Resolves the reviewed patch for an installed package, or the explicit patch root passed by tests and callers. */
export function resolvePatchRoot(options: { prefix?: string; home?: string; patchRoot?: string } = {}) {
  if (options.patchRoot) return resolve(options.patchRoot);
  const prefix = options.prefix ?? officialPrefix(options.home ?? "");
  const version = readInstalledVersion(prefix);
  const root = patchRootForVersion(version);
  if (!lstatSync(join(root, "manifest.json"), { throwIfNoEntry: false })?.isFile()) {
    const available = availablePatchVersions();
    const detail = available.length ? `; reviewed patch versions: ${available.join(", ")}` : "; no reviewed patch exists";
    throw new Error(`Incompatible ${PACKAGE} release ${version}: no reviewed patch directory at patches/pi-roam/${version}${detail}`);
  }
  return root;
}

export function readPatchManifest(patchRoot = DEFAULT_PATCH_ROOT): { manifest: PatchManifest; bytes: Buffer; hash: string; root: string } {
  const root = resolve(patchRoot);
  const path = join(root, "manifest.json");
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch {
    throw new Error(`Missing Pi Roam patch manifest: ${path}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new Error(`Invalid Pi Roam patch manifest: ${path}`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Invalid Pi Roam patch manifest: ${path}`);
  }
  const record = parsed as Record<string, unknown>;
  if (record.package !== PACKAGE || typeof record.version !== "string" || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(record.version)) {
    throw new Error(`Invalid Pi Roam patch manifest package or version: ${path}`);
  }
  if (record.reason !== undefined && typeof record.reason !== "string") {
    throw new Error(`Invalid Pi Roam patch manifest reason: ${path}`);
  }
  if (!Array.isArray(record.files) || record.files.length === 0) {
    throw new Error(`Invalid Pi Roam patch manifest files: ${path}`);
  }
  const seen = new Set<string>();
  const files = record.files.map((value, index): PatchFile => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new Error(`Invalid Pi Roam patch file entry ${index}`);
    }
    const entry = value as Record<string, unknown>;
    const pathValue = entry.path;
    if (typeof pathValue !== "string") throw new Error(`Invalid Pi Roam patch file path at ${index}`);
    safeRelativePath(pathValue);
    if (seen.has(pathValue)) throw new Error(`Duplicate Pi Roam patch file path: ${pathValue}`);
    seen.add(pathValue);
    if (entry.upstream !== null && (typeof entry.upstream !== "string" || !/^[0-9a-f]{64}$/.test(entry.upstream))) {
      throw new Error(`Invalid upstream hash for patch file ${pathValue}`);
    }
    if (typeof entry.patched !== "string" || !/^[0-9a-f]{64}$/.test(entry.patched)) {
      throw new Error(`Invalid patched hash for patch file ${pathValue}`);
    }
    let replacements: PatchReplacement[] | undefined;
    if (entry.replacements !== undefined) {
      if (!Array.isArray(entry.replacements) || entry.replacements.length === 0) {
        throw new Error(`Invalid replacements for patch file ${pathValue}`);
      }
      if (entry.upstream === null) {
        throw new Error(`Replacements need an upstream file for patch file ${pathValue}`);
      }
      replacements = entry.replacements.map((value, index): PatchReplacement => {
        if (typeof value !== "object" || value === null || Array.isArray(value)) {
          throw new Error(`Invalid replacement ${index} for patch file ${pathValue}`);
        }
        const record = value as Record<string, unknown>;
        if (
          typeof record.before !== "string" || record.before === "" ||
          typeof record.after !== "string" || record.after === ""
        ) {
          throw new Error(`Invalid replacement ${index} for patch file ${pathValue}`);
        }
        return { before: record.before, after: record.after };
      });
    }
    return {
      path: pathValue,
      upstream: entry.upstream as string | null,
      patched: entry.patched,
      ...(replacements === undefined ? {} : { replacements }),
    };
  });
  const manifest: PatchManifest = {
    package: record.package,
    version: record.version,
    ...(record.reason === undefined ? {} : { reason: record.reason as string }),
    files,
  };
  return { manifest, bytes, hash: sha256(bytes), root };
}

function verifyPrefix(prefix: string, manifest: PatchManifest) {
  const bin = join(prefix, "bin/pi-roam");
  const packageRoot = packageDir(prefix, manifest.package);
  const entry = join(packageRoot, "dist/pi-roam.js");
  const info = lstatSync(prefix, { throwIfNoEntry: false });
  if (!info?.isDirectory() || realpathSync(prefix) !== resolve(prefix)) {
    throw new Error(`Unexpected Pi Roam installation at ${prefix}`);
  }
  if (!lstatSync(bin, { throwIfNoEntry: false })) {
    throw new Error(`Install ${manifest.package} with npm install -g --prefix "${prefix}" ${manifest.package}`);
  }
  if (realpathSync(dirname(bin)) !== dirname(bin) || realpathSync(bin) !== entry) {
    throw new Error(`Unexpected Pi Roam installation at ${bin}`);
  }
  const entryInfo = lstatSync(entry, { throwIfNoEntry: false });
  if (!entryInfo?.isFile()) throw new Error(`Unexpected Pi Roam installation at ${bin}`);
  let version: string | undefined;
  try {
    const packageJson = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as { version?: unknown };
    if (typeof packageJson.version === "string") version = packageJson.version;
  } catch {
    // Reported as an incompatible installation below.
  }
  if (version !== manifest.version) {
    throw new Error(
      `Incompatible ${manifest.package} release ${version ?? "(unknown)"}: patch targets ${manifest.version}`,
    );
  }
  return { bin, entry, packageRoot };
}

/**
 * Checks every patch file, upstream hash, bundle replacement and patch source without writing to the package.
 * Collects all mismatches so an operator can see which files need a reviewed patch for a new release.
 */
export function checkPatchCompatibility(options: {
  officialPrefix: string;
  manifest: PatchManifest;
  patchRoot: string;
}): PatchCompatibility {
  const { officialPrefix: prefix, manifest, patchRoot } = options;
  const issues: PatchIssue[] = [];
  const label = `Incompatible ${manifest.package} ${manifest.version}`;
  const bin = join(prefix, "bin/pi-roam");
  const packageRoot = packageDir(prefix, manifest.package);
  const entry = join(packageRoot, "dist/pi-roam.js");
  const info = lstatSync(prefix, { throwIfNoEntry: false });
  if (!info?.isDirectory() || realpathSync(prefix) !== resolve(prefix)) {
    issues.push({ kind: "layout", path: ".", message: `Unexpected Pi Roam installation at ${prefix}` });
    return { ok: false, issues };
  }
  if (!lstatSync(bin, { throwIfNoEntry: false }) || realpathSync(dirname(bin)) !== dirname(bin) || realpathSync(bin) !== entry || !lstatSync(entry, { throwIfNoEntry: false })?.isFile()) {
    issues.push({ kind: "layout", path: ".", message: `Unexpected Pi Roam installation at ${bin}` });
    return { ok: false, issues };
  }
  let version: string | undefined;
  try {
    const packageJson = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as { version?: unknown };
    if (typeof packageJson.version === "string") version = packageJson.version;
  } catch {
    // Reported below.
  }
  if (version !== manifest.version) {
    issues.push({
      kind: "version",
      path: "package.json",
      message: `Incompatible ${manifest.package} release ${version ?? "(unknown)"}: patch targets ${manifest.version}`,
      expected: manifest.version,
      actual: version ?? "(unknown)",
    });
  }
  for (const file of manifest.files) {
    if (file.replacements !== undefined) continue;
    const relative = safeRelativePath(file.path);
    const source = join(patchRoot, "files", ...relative);
    const sourceInfo = lstatSync(source, { throwIfNoEntry: false });
    if (!sourceInfo?.isFile()) {
      issues.push({ kind: "source", path: file.path, message: `Pi Roam patch file is missing: ${source}` });
    } else if (fileSha256(source) !== file.patched) {
      issues.push({ kind: "source", path: file.path, message: `Pi Roam patch file does not match its manifest: ${file.path}` });
    }
  }
  for (const file of manifest.files) {
    const relative = safeRelativePath(file.path);
    const target = join(packageRoot, ...relative);
    const targetInfo = lstatSync(target, { throwIfNoEntry: false });
    if (file.upstream === null) {
      if (targetInfo) {
        issues.push({
          kind: "unexpected",
          path: file.path,
          message: `${label}: upstream now has ${file.path}; review the patch`,
        });
      }
      continue;
    }
    if (!targetInfo?.isFile()) {
      issues.push({
        kind: "missing",
        path: file.path,
        message: `${label}: installed ${file.path} does not match the patch; the official package was not changed`,
        expected: file.upstream,
        actual: "(missing)",
      });
      continue;
    }
    const actual = fileSha256(target);
    if (actual !== file.upstream) {
      issues.push({
        kind: "hash",
        path: file.path,
        message: `${label}: installed ${file.path} does not match the patch; the official package was not changed`,
        expected: file.upstream,
        actual,
      });
    }
    if (file.replacements === undefined) continue;
    let text = readFileSync(target, "utf8");
    let replacementFailed = false;
    for (const [index, replacement] of file.replacements.entries()) {
      const occurrences = text.split(replacement.before).length - 1;
      if (occurrences !== 1) {
        replacementFailed = true;
        issues.push({
          kind: "replacement",
          path: file.path,
          message: `Pi Roam patch replacement did not match once in ${file.path}`,
          expected: "1 match",
          actual: `${occurrences} matches (replacement ${index + 1})`,
        });
      } else {
        text = text.replace(replacement.before, () => replacement.after);
      }
    }
    if (!replacementFailed) {
      const patched = Buffer.from(text, "utf8");
      const actualPatched = sha256(patched);
      if (actualPatched !== file.patched) {
        issues.push({
          kind: "hash",
          path: file.path,
          message: `Patched Pi Roam file does not match its manifest: ${file.path}`,
          expected: file.patched,
          actual: actualPatched,
        });
      }
    }
  }
  return { ok: issues.length === 0, issues };
}

function expectedMarker(manifest: PatchManifest, manifestHash: string): StageMarker {
  return {
    format: 1,
    package: manifest.package,
    version: manifest.version,
    manifest: manifestHash,
    files: manifest.files.map(({ path, patched }) => ({ path, patched })),
  };
}

function verifyPatchedFiles(prefix: string, manifest: PatchManifest, label: string) {
  const packageRoot = packageDir(prefix, manifest.package);
  for (const file of manifest.files) {
    const relative = safeRelativePath(file.path);
    const target = join(packageRoot, ...relative);
    const info = lstatSync(target, { throwIfNoEntry: false });
    if (!info?.isFile()) throw new Error(`${label} is missing patched file ${file.path}`);
    if (fileSha256(target) !== file.patched) {
      throw new Error(`${label} patched file does not match the patch: ${file.path}`);
    }
  }
}

function verifyPatchSources(manifest: PatchManifest, patchRoot: string) {
  for (const file of manifest.files) {
    if (file.replacements !== undefined) continue;
    const relative = safeRelativePath(file.path);
    const source = join(patchRoot, "files", ...relative);
    const info = lstatSync(source, { throwIfNoEntry: false });
    if (!info?.isFile()) throw new Error(`Pi Roam patch file is missing: ${source}`);
    if (fileSha256(source) !== file.patched) {
      throw new Error(`Pi Roam patch file does not match its manifest: ${file.path}`);
    }
  }
}

function verifyStagedPrefix(prefix: string, manifest: PatchManifest, manifestHash: string) {
  if (!lstatSync(prefix, { throwIfNoEntry: false })) {
    throw new Error(`Patched Pi Roam installation is not present at ${prefix}`);
  }
  const { bin, entry } = verifyPrefix(prefix, manifest);
  let marker: StageMarker;
  try {
    const parsed = JSON.parse(readFileSync(join(prefix, MARKER), "utf8")) as StageMarker;
    marker = parsed;
  } catch {
    throw new Error(`Patched Pi Roam installation has no valid marker at ${prefix}`);
  }
  if (!isDeepStrictEqual(marker, expectedMarker(manifest, manifestHash))) {
    throw new Error(`Patched Pi Roam installation does not match the current patch at ${prefix}`);
  }
  verifyPatchedFiles(prefix, manifest, "Patched Pi Roam installation");
  return { bin, entry };
}

/** Applies the reviewed patch to a separate copy of an official installation, never changing the official package. */
export function applyRoamPatch(options: {
  home?: string;
  patchRoot?: string;
  officialPrefix?: string;
  targetPrefix?: string;
}): AppliedPatch {
  const official = options.officialPrefix ?? officialPrefix(options.home ?? "");
  const patchRoot = options.patchRoot
    ? resolve(options.patchRoot)
    : options.home
      ? resolvePatchRoot({ home: options.home })
      : resolvePatchRoot({ prefix: official });
  const patch = readPatchManifest(patchRoot);
  const compatibility = checkPatchCompatibility({ officialPrefix: official, manifest: patch.manifest, patchRoot: patch.root });
  if (!compatibility.ok) throw new Error(compatibility.issues[0].message);
  verifyPrefix(official, patch.manifest);
  const target = options.targetPrefix ?? stagedPrefix(options.home ?? "");
  const parent = dirname(target);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const existing = lstatSync(target, { throwIfNoEntry: false });
  if (existing && (!existing.isDirectory() || existing.isSymbolicLink())) {
    throw new Error(`Unsafe patched Pi Roam location: ${target}`);
  }
  const temp = mkdtempSync(join(parent, ".rill-midi-patched-"));
  try {
    cpSync(official, temp, { recursive: true, verbatimSymlinks: true });
    const packageRoot = packageDir(temp, patch.manifest.package);
    if (realpathSync(packageRoot) !== packageRoot) throw new Error(`Unsafe staged Pi Roam package: ${packageRoot}`);
    for (const file of patch.manifest.files) {
      const relative = safeRelativePath(file.path);
      const dest = join(packageRoot, ...relative);
      mkdirSync(dirname(dest), { recursive: true });
      if (file.replacements !== undefined) {
        let text = readFileSync(dest, "utf8");
        for (const replacement of file.replacements) {
          const occurrences = text.split(replacement.before).length - 1;
          if (occurrences !== 1) {
            throw new Error(`Pi Roam patch replacement did not match once in ${file.path}`);
          }
          text = text.replace(replacement.before, () => replacement.after);
        }
        const patched = Buffer.from(text, "utf8");
        if (sha256(patched) !== file.patched) {
          throw new Error(`Patched Pi Roam file does not match its manifest: ${file.path}`);
        }
        writeFileSync(dest, patched, { mode: 0o644 });
      } else {
        const source = join(patch.root, "files", ...relative);
        writeFileSync(dest, readFileSync(source), { mode: 0o644 });
      }
    }
    const marker = expectedMarker(patch.manifest, patch.hash);
    writeFileSync(join(temp, MARKER), JSON.stringify(marker, null, 2) + "\n", { mode: 0o600 });
    verifyStagedPrefix(temp, patch.manifest, patch.hash);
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
    return { prefix: target, bin: join(target, "bin/pi-roam"), entry: verifyStagedPrefix(target, patch.manifest, patch.hash).entry, manifest: patch.manifest };
  } catch (error) {
    if (existsSync(temp)) rmSync(temp, { recursive: true, force: true });
    throw error;
  }
}

/** Verifies the official install still matches its reviewed patch and the staged copy is current and intact. */
export function verifyRoamPatch(options: { home: string; patchRoot?: string }): AppliedPatch {
  const prefix = officialPrefix(options.home);
  const patchRoot = resolvePatchRoot({ prefix, patchRoot: options.patchRoot });
  const patch = readPatchManifest(patchRoot);
  verifyPrefix(prefix, patch.manifest);
  const staged = stagedPrefix(options.home);
  let stagedResult: { bin: string; entry: string };
  try {
    stagedResult = verifyStagedPrefix(staged, patch.manifest, patch.hash);
  } catch (error) {
    throw new Error(
      `Pi Roam ${patch.manifest.version} patch is not ready: ${(error as Error).message}. Run rill midi patch apply first`,
    );
  }
  return { prefix: staged, bin: stagedResult.bin, entry: stagedResult.entry, manifest: patch.manifest };
}

/** Reports whether the patch is applied, missing or incompatible with the installed package. */
export function roamPatchStatus(options: { home: string; patchRoot?: string }): RoamPatchStatus {
  let patch: ReturnType<typeof readPatchManifest>;
  try {
    const prefix = officialPrefix(options.home);
    const patchRoot = resolvePatchRoot({ prefix, patchRoot: options.patchRoot });
    patch = readPatchManifest(patchRoot);
    verifyPrefix(prefix, patch.manifest);
  } catch (error) {
    return { state: "incompatible", message: (error as Error).message };
  }
  try {
    verifyStagedPrefix(stagedPrefix(options.home), patch.manifest, patch.hash);
    return {
      state: "applied",
      message: `${patch.manifest.package} ${patch.manifest.version}: patch applied (${patch.manifest.files.length} files)`,
    };
  } catch (error) {
    return { state: "not_applied", message: `${(error as Error).message}. Run rill midi patch apply` };
  }
}

/** Reads the patch marker and version of a staged copy for version records and backup checks. */
export function readStageMarker(prefix: string): StageMarker | undefined {
  try {
    return JSON.parse(readFileSync(join(prefix, MARKER), "utf8")) as StageMarker;
  } catch {
    return undefined;
  }
}
