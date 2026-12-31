import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { copyMidiPluginSource } from "./midi-plugin.ts";
import { migrateLegacyPluginRegistry } from "./midi-managed.ts";
import { checkTree, privateDirectory } from "./midi-profile.ts";
import {
  DEFAULT_PATCH_ROOT,
  readPatchManifest,
  readStageMarker,
  officialPrefix,
  stagedPrefix,
  verifyRoamPatch,
} from "./midi-patch.ts";

export type BackupFile = {
  path: string;
  type: "file" | "symlink";
  mode?: number;
  size?: number;
  sha256?: string;
  target?: string;
};

export type BackupManifest = {
  format: 1;
  id: string;
  kind: "upgrade-backup" | "preserved-after-upgrade" | "failed-upgrade" | "plugin-install-backup" | "plugin-update-backup";
  createdAt: string;
  complete: boolean;
  source: {
    officialVersion: string;
    patchVersion: string;
    patchManifest: string;
    pluginVersion: string;
    vaultKeyNames: string[];
    hadSkills: boolean;
    pluginSources?: { link: string; target: string; kind: "internal" | "external" }[];
  };
  targetVersion?: string;
  files: BackupFile[];
  databases: { path: string; integrity: "ok"; sha256: string }[];
  checks: {
    profile: boolean;
    skills: boolean;
    vault: boolean;
    program: boolean;
    patch: boolean;
    plugin: boolean;
  };
};

export type BackupVerification = {
  ok: boolean;
  manifest?: BackupManifest;
  issues: string[];
};

type SnapshotMode = "upgrade-backup" | "preserved-after-upgrade" | "failed-upgrade" | "plugin-install-backup" | "plugin-update-backup";

function sha256(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}

function fileSha256(path: string) {
  return sha256(readFileSync(path));
}

function privateMode(path: string, mode: number) {
  chmodSync(path, mode);
}

function safeChildPath(root: string, child: string) {
  const path = resolve(root, child);
  if (path !== root && !path.startsWith(root + sep)) throw new Error(`Unsafe backup path: ${child}`);
  return path;
}

function listTrees(root: string): { files: BackupFile[]; dirs: string[] } {
  const files: BackupFile[] = [];
  const dirs: string[] = [];
  const visit = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      const info = lstatSync(path);
      const rel = relative(root, path).split(sep).join("/");
      if (info.isDirectory()) {
        dirs.push(rel);
        visit(path);
      } else if (info.isSymbolicLink()) {
        files.push({ path: rel, type: "symlink", target: readlinkSync(path) });
      } else if (info.isFile()) {
        files.push({ path: rel, type: "file", mode: info.mode & 0o777, size: info.size, sha256: fileSha256(path) });
      }
    }
  };
  visit(root);
  return { files, dirs };
}

export function verifySqliteIntegrity(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const rows = db.prepare("PRAGMA integrity_check").all() as Record<string, unknown>[];
    return rows.length === 1 && Object.values(rows[0])[0] === "ok";
  } finally {
    db.close();
  }
}

/** Takes a consistent single-file SQLite snapshot without changing the source. */
function snapshotSqlite(source: string, destination: string) {
  const temp = mkdtempSync(join(dirname(destination), ".sqlite-snapshot-"));
  try {
    const copy = join(temp, "copy.sqlite");
    copyFileSync(source, copy);
    if (existsSync(`${source}-wal`)) copyFileSync(`${source}-wal`, `${copy}-wal`);
    const db = new DatabaseSync(copy);
    try {
      if (existsSync(destination)) rmSync(destination);
      const escaped = destination.replaceAll("'", "''");
      db.exec(`VACUUM INTO '${escaped}'`);
    } finally {
      db.close();
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  privateMode(destination, 0o600);
  if (!verifySqliteIntegrity(destination)) throw new Error(`SQLite snapshot failed integrity_check: ${destination}`);
  return fileSha256(destination);
}

function copyPrivateFile(source: string, destination: string) {
  mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
  copyFileSync(source, destination);
  privateMode(destination, 0o600);
}

function copyPrivateTree(source: string, destination: string, options: { refuseLinks: boolean }) {
  const enter = (from: string, to: string) => {
    mkdirSync(to, { recursive: true, mode: 0o700 });
    privateMode(to, 0o700);
    for (const name of readdirSync(from)) {
      const src = join(from, name);
      const dst = join(to, name);
      const info = lstatSync(src);
      if (info.isDirectory()) {
        enter(src, dst);
      } else if (info.isSymbolicLink()) {
        if (options.refuseLinks) throw new Error(`Unsafe link in backup source: ${src}`);
        throw new Error(`Unsafe link in backup source: ${src}`);
      } else if (info.isFile()) {
        if (options.refuseLinks && info.nlink > 1) throw new Error(`Unsafe hard link in backup source: ${src}`);
        copyPrivateFile(src, dst);
      }
    }
  };
  enter(source, destination);
}

const SKIPPED_PROFILE_DIRECTORIES = new Set(["cache", "logs", "tmp"]);

type PluginSourceSummary = NonNullable<BackupManifest["source"]["pluginSources"]>[number];

function copyPluginCopies(source: string, destination: string, databases: BackupManifest["databases"], databaseRoot: string) {
  const enter = (from: string, to: string) => {
    mkdirSync(to, { recursive: true, mode: 0o700 });
    privateMode(to, 0o700);
    for (const name of readdirSync(from)) {
      const src = join(from, name);
      const dst = join(to, name);
      const info = lstatSync(src);
      if (info.isDirectory()) {
        enter(src, dst);
      } else if (info.isSymbolicLink()) {
        // Package managers create relative links inside node_modules. Preserve the link target raw and never follow it.
        const raw = readlinkSync(src);
        if (!raw || raw.includes("\0")) throw new Error(`Unsafe link in plugin copy: ${src}`);
        symlinkSync(raw, dst);
      } else if (info.isSocket()) {
        continue;
      } else if (info.isFile()) {
        if (name.endsWith(".sqlite-wal") || name.endsWith(".sqlite-shm")) continue;
        if (name.endsWith(".sqlite")) {
          const digest = snapshotSqlite(src, dst);
          databases.push({ path: relative(databaseRoot, dst).split(sep).join("/"), integrity: "ok", sha256: digest });
        } else {
          copyPrivateFile(src, dst);
        }
      }
    }
  };
  enter(source, destination);
}

function copyProfileSnapshot(source: string, destination: string) {
  const databases: BackupManifest["databases"] = [];
  const pluginSources: PluginSourceSummary[] = [];
  const databaseRoot = dirname(destination);
  const visit = (from: string, to: string, topLevel: boolean) => {
    mkdirSync(to, { recursive: true, mode: 0o700 });
    privateMode(to, 0o700);
    for (const name of readdirSync(from)) {
      if (topLevel && SKIPPED_PROFILE_DIRECTORIES.has(name)) continue;
      const src = join(from, name);
      const dst = join(to, name);
      const info = lstatSync(src);
      if (topLevel && name === "plugin-sources") {
        if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid!()) throw new Error(`Unsafe Roam profile entry: ${src}`);
        mkdirSync(dst, { recursive: true, mode: 0o700 });
        privateMode(dst, 0o700);
        for (const linkName of readdirSync(src).sort()) {
          const linkSource = join(src, linkName);
          const linkInfo = lstatSync(linkSource);
          if (!linkInfo.isSymbolicLink() || linkInfo.uid !== process.getuid!()) throw new Error(`Unsafe Roam profile entry: ${linkSource}`);
          const raw = readlinkSync(linkSource);
          if (!raw || raw.includes("\0")) throw new Error(`Unsafe Roam profile entry: ${linkSource}`);
          const target = resolve(src, raw);
          const rel = relative(source, target);
          if (rel !== "" && !rel.startsWith("..") && !isAbsolute(rel)) {
            // Internal links are archived relative to the backup profile; absolute live targets are normalized.
            const backupTarget = join(destination, ...rel.split(sep));
            symlinkSync(relative(dst, backupTarget), join(dst, linkName));
            pluginSources.push({ link: linkName, target: rel.split(sep).join("/"), kind: "internal" });
          } else {
            // A local folder source stays an absolute link. Its folder is external and is never copied.
            symlinkSync(raw, join(dst, linkName));
            pluginSources.push({ link: linkName, target: raw, kind: "external" });
          }
        }
      } else if (topLevel && name === "plugin-copies") {
        if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid!()) throw new Error(`Unsafe Roam profile entry: ${src}`);
        copyPluginCopies(src, dst, databases, databaseRoot);
      } else if (info.isDirectory()) {
        visit(src, dst, false);
      } else if (info.isSymbolicLink()) {
        throw new Error(`Unsafe Roam profile entry: ${src}`);
      } else if (info.isSocket()) {
        continue;
      } else if (info.isFile()) {
        if (info.nlink > 1) throw new Error(`Unsafe Roam profile entry: ${src}`);
        if (name.endsWith(".sqlite-wal") || name.endsWith(".sqlite-shm")) continue;
        if (name.endsWith(".sqlite")) {
          const digest = snapshotSqlite(src, dst);
          databases.push({
            path: relative(databaseRoot, dst).split(sep).join("/"),
            integrity: "ok",
            sha256: digest,
          });
        } else {
          copyPrivateFile(src, dst);
        }
      }
    }
  };
  visit(source, destination, true);
  return { databases, pluginSources };
}

function readPackagedPluginVersion() {
  try {
    const parsed = JSON.parse(readFileSync(fileURLToPath(new URL("../../midi/plugin.json", import.meta.url)), "utf8")) as { version?: unknown };
    if (typeof parsed.version === "string") return parsed.version;
  } catch {
    // Reported as unknown in the backup version record.
  }
  return "unknown";
}

function readInstalledVersion(prefix: string) {
  try {
    const parsed = JSON.parse(readFileSync(join(prefix, "lib/node_modules/@earendil-works/pi-roam/package.json"), "utf8")) as { version?: unknown };
    return typeof parsed.version === "string" ? parsed.version : "unknown";
  } catch {
    return "unknown";
  }
}

function writeJson(path: string, data: unknown) {
  const temp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(temp, JSON.stringify(data, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  privateMode(temp, 0o600);
  renameSync(temp, path);
}

/** Creates a private, self-contained snapshot of the Midi Rill profile, vault key, patch, plugin and programs. */
export function createBackupSnapshot(options: {
  home: string;
  dest: string;
  id: string;
  kind: SnapshotMode;
  targetVersion?: string;
  patchRoot?: string;
  requireHealthy?: boolean;
}): BackupManifest {
  const { home, dest, id, kind } = options;
  const root = join(home, ".rill");
  const data = join(root, "roam");
  const official = officialPrefix(home);
  const patched = stagedPrefix(home);
  if (lstatSync(dest, { throwIfNoEntry: false })) {
    throw new Error(`Backup directory already exists: ${dest}`);
  }
  privateDirectory(root);
  mkdirSync(dest, { mode: 0o700 });
  privateMode(dest, 0o700);
  try {
    if (options.requireHealthy) {
      verifyRoamPatch({ home, patchRoot: options.patchRoot });
    }
    let officialVersion = readInstalledVersion(official);
    let patchVersion = "unknown";
    let patchManifest = "unknown";
    let patchCopied = false;
    try {
      const patchRoot = options.patchRoot ?? DEFAULT_PATCH_ROOT;
      const rules = readPatchManifest(patchRoot);
      cpSync(patchRoot, join(dest, "patch"), { recursive: true, verbatimSymlinks: true });
      patchCopied = true;
      const marker = readStageMarker(patched);
      patchVersion = marker?.version ?? officialVersion;
      patchManifest = marker?.manifest ?? rules.hash;
    } catch (error) {
      if (options.requireHealthy) throw error;
    }
    const checks: BackupManifest["checks"] = {
      profile: false, skills: false, vault: false, program: false, patch: patchCopied, plugin: false,
    };
    let databases: BackupManifest["databases"] = [];
    let pluginSources: PluginSourceSummary[] = [];
    if (lstatSync(data, { throwIfNoEntry: false })) {
      checkTree(data, { profileData: true });
      migrateLegacyPluginRegistry(data);
      const snapshot = copyProfileSnapshot(data, join(dest, "profile"));
      databases = snapshot.databases;
      pluginSources = snapshot.pluginSources;
      checks.profile = true;
    } else if (options.requireHealthy) {
      throw new Error(`Midi Rill profile is missing: ${data}`);
    }
    const skillsPath = join(root, "skills");
    let hadSkills = false;
    if (lstatSync(skillsPath, { throwIfNoEntry: false })) {
      const info = lstatSync(skillsPath);
      if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid!()) {
        throw new Error(`Unsafe Rill skills directory: ${skillsPath}`);
      }
      copyPrivateTree(skillsPath, join(dest, "skills"), { refuseLinks: true });
      hadSkills = true;
      checks.skills = true;
    }
    const vaultNames: string[] = [];
    for (const name of readdirSync(root).sort()) {
      if (!name.startsWith(".roam.secrets-key-")) continue;
      const vault = join(root, name);
      privateDirectory(vault);
      checkTree(vault);
      copyPrivateTree(vault, join(dest, "vault", name), { refuseLinks: true });
      vaultNames.push(name);
    }
    checks.vault = true;
    const sourcePrefix = join(dest, "plugin/source");
    copyMidiPluginSource(sourcePrefix);
    privateMode(sourcePrefix, 0o700);
    const pluginVersion = readPackagedPluginVersion();
    checks.plugin = true;
    let copiedPrograms = 0;
    for (const [name, source] of [["official", official], ["patched", patched]] as const) {
      if (!lstatSync(source, { throwIfNoEntry: false })) {
        if (options.requireHealthy) throw new Error(`Midi Rill program is missing: ${source}`);
        continue;
      }
      cpSync(source, join(dest, "program", name), { recursive: true, verbatimSymlinks: true });
      copiedPrograms += 1;
    }
    checks.program = copiedPrograms === 2;
    if (checks.program) {
      officialVersion = readInstalledVersion(join(dest, "program/official"));
      const marker = readStageMarker(join(dest, "program/patched"));
      if (marker) {
        patchVersion = marker.version;
        patchManifest = marker.manifest;
      }
    }
    const createdAt = new Date().toISOString();
    const version = {
      format: 1,
      id,
      kind,
      createdAt,
      officialVersion,
      patchVersion,
      patchManifest,
      pluginVersion,
      vaultKeysIncluded: vaultNames,
      skillsIncluded: hadSkills,
      databaseSnapshots: databases.map((entry) => entry.path),
      pluginSources,
      scope: "Midi Rill profile, native plugin sources and copies, Skills, vault key directories, adaptation rules, plugin source and both program folders",
    };
    writeJson(join(dest, "version.json"), version);
    const { files } = listTrees(dest);
    const manifest: BackupManifest = {
      format: 1,
      id,
      kind,
      createdAt,
      complete: true,
      source: {
        officialVersion,
        patchVersion,
        patchManifest,
        pluginVersion,
        vaultKeyNames: vaultNames,
        hadSkills,
        pluginSources,
      },
      ...(options.targetVersion === undefined ? {} : { targetVersion: options.targetVersion }),
      files,
      databases,
      checks,
    };
    writeJson(join(dest, "manifest.json"), manifest);
    const verification = verifyBackup(dest);
    if (!verification.ok) throw new Error(verification.issues.join("; "));
    return manifest;
  } catch (error) {
    throw error;
  }
}

/** Recomputes every snapshot file hash, checks SQLite integrity and confirms the stored program and patch match. */
export function verifyBackup(dest: string): BackupVerification {
  const issues: string[] = [];
  const rootInfo = lstatSync(dest, { throwIfNoEntry: false });
  if (!rootInfo?.isDirectory() || rootInfo.isSymbolicLink() || rootInfo.uid !== process.getuid!() || (rootInfo.mode & 0o077)) {
    return { ok: false, issues: [`Backup directory is not private: ${dest}`] };
  }
  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(readFileSync(join(dest, "manifest.json"), "utf8")) as BackupManifest;
  } catch {
    return { ok: false, issues: [`Missing or invalid backup manifest at ${join(dest, "manifest.json")}`] };
  }
  if (manifest.format !== 1 || manifest.complete !== true || typeof manifest.id !== "string") {
    return { ok: false, manifest, issues: ["Invalid backup manifest format"] };
  }
  const listed = new Map(manifest.files.map((entry) => [entry.path, entry]));
  for (const [path, entry] of listed) {
    let full: string;
    try {
      full = safeChildPath(dest, path);
    } catch {
      issues.push(`Unsafe path in backup manifest: ${path}`);
      continue;
    }
    const info = lstatSync(full, { throwIfNoEntry: false });
    if (!info) {
      issues.push(`Missing backup file: ${path}`);
      continue;
    }
    if (entry.type === "symlink") {
      if (!info.isSymbolicLink() || readlinkSync(full) !== entry.target) issues.push(`Backup symlink changed: ${path}`);
      if (path.startsWith("profile/")) {
        const rest = path.slice("profile/".length);
        if (rest.startsWith("plugin-sources/") && !rest.slice("plugin-sources/".length).includes("/")) {
          const raw = entry.target ?? "";
          if (!raw || raw.includes("\0")) {
            issues.push(`Unsafe backup link: ${path}`);
          } else if (!isAbsolute(raw)) {
            const resolved = resolve(dirname(full), raw);
            const profileRoot = join(dest, "profile");
            const rel = relative(profileRoot, resolved);
            if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) issues.push(`Unsafe backup link: ${path}`);
          }
          // External local-folder links remain absolute and are never followed or copied into the backup.
        } else if (rest.startsWith("plugin-copies/")) {
          if (!entry.target || entry.target.includes("\0")) issues.push(`Unsafe backup link: ${path}`);
        } else {
          issues.push(`Unsafe backup link: ${path}`);
        }
      } else if (!path.startsWith("program/")) {
        issues.push(`Unsafe backup link: ${path}`);
      }
    } else if (!info.isFile()) {
      issues.push(`Backup file type changed: ${path}`);
    } else {
      if (entry.mode !== undefined && (info.mode & 0o777) !== entry.mode) issues.push(`Backup mode changed: ${path}`);
      if (entry.size !== undefined && info.size !== entry.size) issues.push(`Backup size changed: ${path}`);
      if (entry.sha256 !== fileSha256(full)) issues.push(`Backup checksum mismatch: ${path}`);
    }
  }
  const actual = listTrees(dest);
  for (const entry of actual.files) {
    if (entry.path === "manifest.json") continue;
    if (!listed.has(entry.path)) issues.push(`Unexpected file in backup: ${entry.path}`);
  }
  for (const entry of manifest.databases) {
    const full = safeChildPath(dest, entry.path);
    if (!existsSync(full)) {
      issues.push(`Missing database snapshot: ${entry.path}`);
      continue;
    }
    try {
      if (!verifySqliteIntegrity(full)) issues.push(`Database integrity_check failed: ${entry.path}`);
    } catch (error) {
      issues.push(`Database snapshot could not be opened: ${entry.path} (${(error as Error).message})`);
    }
  }
  try {
    const version = JSON.parse(readFileSync(join(dest, "version.json"), "utf8")) as {
      officialVersion?: string;
      patchVersion?: string;
      patchManifest?: string;
    };
    if (version.officialVersion !== manifest.source.officialVersion) issues.push("Backup version record does not match the manifest");
    if (version.patchManifest !== manifest.source.patchManifest) issues.push("Backup patch record does not match the manifest");
    if (manifest.checks.program) {
      const official = join(dest, "program/official");
      const patched = join(dest, "program/patched");
      if (readInstalledVersion(official) !== manifest.source.officialVersion) issues.push("Backup official program version changed");
      const marker = readStageMarker(patched);
      if (!marker) {
        issues.push("Backup patched program marker is missing");
      } else {
        if (marker.version !== manifest.source.patchVersion) issues.push("Backup patched program version changed");
        if (marker.manifest !== manifest.source.patchManifest) issues.push("Backup patched program manifest changed");
      }
    }
  } catch (error) {
    issues.push(`Backup version record is invalid: ${(error as Error).message}`);
  }
  if (manifest.source.pluginSources !== undefined) {
    if (!Array.isArray(manifest.source.pluginSources)) {
      issues.push("Backup plugin source records are invalid");
    } else {
      for (const source of manifest.source.pluginSources) {
        if (
          typeof source?.link !== "string" || source.link.includes("/") || typeof source.target !== "string" ||
          !["internal", "external"].includes(source.kind)
        ) {
          issues.push("Backup plugin source record is invalid");
        }
      }
    }
  }
  if (existsSync(join(dest, "profile"))) {
    try {
      checkTree(join(dest, "profile"), { profileData: true });
    } catch (error) {
      issues.push(`Backup profile layout is invalid: ${(error as Error).message}`);
    }
  }
  for (const name of manifest.source.vaultKeyNames) {
    const dir = join(dest, "vault", name);
    try {
      const info = lstatSync(dir);
      if (!info.isDirectory() || (info.mode & 0o077)) issues.push(`Vault key directory is not private: ${name}`);
      const key = lstatSync(join(dir, "key"));
      if (!key.isFile() || (key.mode & 0o077)) issues.push(`Vault key file is not private: ${name}`);
    } catch {
      issues.push(`Vault key directory is missing: ${name}`);
    }
  }
  return { ok: issues.length === 0, manifest, issues };
}

function copyProfileTree(source: string, destination: string) {
  const enter = (from: string, to: string) => {
    mkdirSync(to, { recursive: true, mode: 0o700 });
    privateMode(to, 0o700);
    for (const name of readdirSync(from)) {
      const src = join(from, name);
      const dst = join(to, name);
      const info = lstatSync(src);
      const rel = relative(source, src).split(sep);
      if (info.isDirectory()) {
        enter(src, dst);
      } else if (info.isSymbolicLink()) {
        if (rel[0] === "plugin-sources" && rel.length === 2) {
          const raw = readlinkSync(src);
          if (!raw || raw.includes("\0")) throw new Error(`Unsafe profile link in backup: ${src}`);
          if (!isAbsolute(raw)) {
            const resolved = resolve(dirname(src), raw);
            const inside = relative(source, resolved);
            if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) {
              throw new Error(`Unsafe profile link in backup: ${src}`);
            }
          }
          symlinkSync(raw, dst);
          continue;
        }
        if (rel[0] === "plugin-copies" && rel.length >= 2) {
          const raw = readlinkSync(src);
          if (!raw || raw.includes("\0")) throw new Error(`Unsafe profile link in backup: ${src}`);
          symlinkSync(raw, dst);
          continue;
        }
        throw new Error(`Unsafe link in backup source: ${src}`);
      } else if (info.isFile()) {
        if (rel[0] !== "plugin-copies" && info.nlink > 1) throw new Error(`Unsafe hard link in backup source: ${src}`);
        copyPrivateFile(src, dst);
      }
    }
  };
  enter(source, destination);
}

function replaceDirectory(source: string, target: string, options: { privateTree: boolean; profileTree?: boolean }) {
  const parent = dirname(target);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const temp = join(parent, `.restore-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  try {
    if (options.profileTree) copyProfileTree(source, temp);
    else if (options.privateTree) copyPrivateTree(source, temp, { refuseLinks: false });
    else cpSync(source, temp, { recursive: true, verbatimSymlinks: true });
    if (existsSync(target)) rmSync(target, { recursive: true, force: true });
    renameSync(temp, target);
  } catch (error) {
    if (existsSync(temp)) rmSync(temp, { recursive: true, force: true });
    throw error;
  }
}

/**
 * Restores a verified backup over the active Rill Midi paths. The caller stops the service and preserves the
 * current state in a separate archive first.
 */
export function restoreBackup(dest: string, home: string) {
  const verification = verifyBackup(dest);
  if (!verification.ok || !verification.manifest) {
    throw new Error(`Backup verification failed: ${verification.issues.join("; ")}`);
  }
  const manifest = verification.manifest;
  const root = join(home, ".rill");
  const data = join(root, "roam");
  privateDirectory(root);
  if (manifest.checks.profile) {
    replaceDirectory(join(dest, "profile"), data, { privateTree: true, profileTree: true });
    privateMode(data, 0o700);
    checkTree(data, { profileData: true });
    migrateLegacyPluginRegistry(data);
  }
  const skills = join(root, "skills");
  if (existsSync(skills)) rmSync(skills, { recursive: true, force: true });
  if (manifest.checks.skills && existsSync(join(dest, "skills"))) {
    replaceDirectory(join(dest, "skills"), skills, { privateTree: true });
  }
  for (const name of readdirSync(root)) {
    if (name.startsWith(".roam.secrets-key-")) rmSync(join(root, name), { recursive: true, force: true });
  }
  for (const name of manifest.source.vaultKeyNames) {
    replaceDirectory(join(dest, "vault", name), join(root, name), { privateTree: true });
  }
  if (manifest.checks.program) {
    for (const name of ["official", "patched"] as const) {
      const source = join(dest, "program", name);
      if (!existsSync(source)) continue;
      const target = name === "official" ? officialPrefix(home) : stagedPrefix(home);
      replaceDirectory(source, target, { privateTree: false });
      try {
        chmodSync(target, 0o755);
      } catch {
        // The directory mode is restored when possible; file modes come from the backup.
      }
    }
  }
  const restored = verifyBackup(dest);
  if (!restored.ok) throw new Error(`Backup changed during restore: ${restored.issues.join("; ")}`);
  return {
    externalPluginSources: (manifest.source.pluginSources ?? [])
      .filter((source) => source.kind === "external")
      .map((source) => ({ link: source.link, target: source.target, available: Boolean(lstatSync(source.target, { throwIfNoEntry: false })?.isDirectory()) })),
  };
}

export function liveDatabasePaths(home: string) {
  const data = join(home, ".rill/roam");
  const paths: string[] = [];
  const visit = (dir: string) => {
    if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (dir === data && SKIPPED_PROFILE_DIRECTORIES.has(entry.name)) continue;
        visit(path);
      } else if (entry.isFile() && entry.name.endsWith(".sqlite")) {
        paths.push(path);
      }
    }
  };
  visit(data);
  return paths.sort();
}

export function verifyLiveDatabases(home: string) {
  for (const path of liveDatabasePaths(home)) {
    if (!verifySqliteIntegrity(path)) throw new Error(`Database integrity_check failed: ${path}`);
  }
}


