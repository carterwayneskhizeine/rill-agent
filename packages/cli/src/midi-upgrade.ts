import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkCandidateCompatibility,
  compareVersions,
  compatibilityInputForRecord,
  installCandidate,
  queryOfficialRelease,
  reservePort,
  waitForHttp,
  type CompatibilityIssue,
  type InstalledCandidate,
  type ReleaseInfo,
} from "./midi-compat.ts";
import {
  type ManagedPluginRecord,
  type SupportedPlugin,
  validateManagedPluginState,
} from "./midi-managed.ts";
import {
  createBackupSnapshot,
  restoreBackup,
  verifyBackup,
  verifyLiveDatabases,
} from "./midi-backup.ts";
import {
  applyRoamPatch,
  availablePatchVersions,
  checkPatchCompatibility,
  officialPrefix,
  patchRootForVersion,
  readPatchManifest,
  readStageMarker,
  resolvePatchRoot,
  stagedPrefix,
  verifyRoamPatch,
  type PatchIssue,
  type PatchManifest,
} from "./midi-patch.ts";
import {
  buildRoamEnvironment,
  checkConfig,
  checkDevicePolicy,
  checkTree,
  checkVaultDirectories,
  prepareRoamData,
  privateDirectory,
  verifyRoamPaths,
} from "./midi-profile.ts";
import { DatabaseSync } from "node:sqlite";

export type UpgradePhase = "staging" | "checked" | "stopped" | "backed_up" | "switching" | "switched" | "verifying" | "restoring";

export type UpgradeTransaction = {
  id: string;
  kind: "upgrade" | "reinstall" | "rollback" | "plugin-install" | "plugin-update";
  phase: UpgradePhase;
  fromVersion: string;
  toVersion: string;
  backupId?: string;
  wasRunning?: boolean;
  port?: number;
  startedAt: string;
  pid: number;
};

export type UpgradeLast = {
  id: string;
  kind: "upgrade" | "reinstall" | "rollback" | "plugin-install" | "plugin-update";
  status: "completed" | "failed" | "rejected" | "rolled_back";
  fromVersion: string;
  toVersion: string;
  backupId?: string;
  archive?: string;
  message: string;
  completedAt: string;
  recovery?: string;
};

export type UpgradeState = {
  format: 1;
  active?: {
    version: string;
    patchVersion?: string;
    patchManifest?: string;
    pluginVersion?: string;
    integrity?: string;
    installedAt?: string;
    restoredAt?: string;
    previousBackupId?: string;
  };
  transaction?: UpgradeTransaction;
  last?: UpgradeLast;
};

type LockOwner = { pid: number; id: string; kind: string; startedAt: string };

type CheckEntry = { area: string; ok: boolean; detail: string };

export type MidiUpgradeCheckResult = {
  ok: boolean;
  currentVersion: string;
  latestVersion: string;
  kind: "upgrade" | "reinstall" | "none";
  message: string;
  checks: CheckEntry[];
  issues: CompatibilityIssue[];
  patchIssues: PatchIssue[];
};

export type MidiUpgradeResult = {
  kind: "upgrade" | "reinstall";
  fromVersion: string;
  toVersion: string;
  backupId: string;
  backupDir: string;
  wasRunning: boolean;
  port?: number;
  message: string;
  checks: CheckEntry[];
};

export type MidiRollbackResult = {
  fromVersion: string;
  restoredVersion: string;
  backupId: string;
  backupDir: string;
  archiveDir: string;
  wasRunning: boolean;
  port?: number;
  serviceError?: string;
  message: string;
};

export function upgradeDirectory(home: string) {
  return join(home, ".rill/midi-upgrade");
}

function statePath(home: string) {
  return join(upgradeDirectory(home), "state.json");
}

function backupsDirectory(home: string) {
  return join(upgradeDirectory(home), "backups");
}

function archivesDirectory(home: string) {
  return join(upgradeDirectory(home), "archives");
}

function ensureUpgradeDirectory(home: string) {
  const root = join(home, ".rill");
  privateDirectory(root);
  const dir = upgradeDirectory(home);
  if (!lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir, { mode: 0o700 });
  privateDirectory(dir);
  return dir;
}

export function readUpgradeState(home: string): UpgradeState | undefined {
  const path = statePath(home);
  if (!lstatSync(path, { throwIfNoEntry: false })) return undefined;
  const info = lstatSync(path);
  if (!info.isFile() || info.uid !== process.getuid!() || (info.mode & 0o077)) {
    throw new Error(`Unsafe Midi Rill upgrade state file: ${path}`);
  }
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as UpgradeState;
    if (parsed.format !== 1) throw new Error("format");
    return parsed;
  } catch {
    throw new Error(`Unreadable Midi Rill upgrade state: ${path}`);
  }
}

function writeState(home: string, state: UpgradeState) {
  ensureUpgradeDirectory(home);
  const path = statePath(home);
  const temp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(temp, JSON.stringify(state, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  chmodSync(temp, 0o600);
  renameSync(temp, path);
}

function updateState(home: string, change: (state: UpgradeState) => UpgradeState) {
  const current = readUpgradeState(home) ?? { format: 1 as const };
  writeState(home, change(current));
}

function lockPath(home: string) {
  return join(upgradeDirectory(home), "lock");
}

function readLock(home: string): LockOwner | undefined {
  try {
    return JSON.parse(readFileSync(join(lockPath(home), "owner.json"), "utf8")) as LockOwner;
  } catch {
    return undefined;
  }
}

function pidAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function acquireLock(home: string, owner: LockOwner, allowStale: boolean) {
  ensureUpgradeDirectory(home);
  const dir = lockPath(home);
  try {
    mkdirSync(dir, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const existing = readLock(home);
    if (existing && pidAlive(existing.pid) && existing.pid !== process.pid) {
      throw new Error(`Another Midi Rill upgrade is running (pid ${existing.pid}, ${existing.kind} ${existing.id})`);
    }
    if (!allowStale) {
      const state = readUpgradeState(home);
      if (state?.transaction) {
        throw new Error(
          `Midi Rill ${state.transaction.kind} ${state.transaction.id} did not finish (phase ${state.transaction.phase}). ` +
            `Run "rill midi rollback" to restore the previous version.`,
        );
      }
      throw new Error(`Midi Rill upgrade was interrupted (leftover lock pid ${existing?.pid ?? "unknown"}). Run "rill midi rollback" to recover.`);
    }
    const stale = join(upgradeDirectory(home), `stale-lock-${Date.now()}`);
    renameSync(dir, stale);
    mkdirSync(dir, { mode: 0o700 });
  }
  chmodSync(dir, 0o700);
  writeFileSync(join(dir, "owner.json"), JSON.stringify(owner), { mode: 0o600 });
  return () => rmSync(dir, { recursive: true, force: true });
}

/** Refuses ordinary Midi Rill lifecycle commands while an upgrade or rollback is incomplete. */
export function assertNoIncompleteUpgrade(home: string) {
  if (!lstatSync(upgradeDirectory(home), { throwIfNoEntry: false })) return;
  const state = readUpgradeState(home);
  if (state?.transaction) {
    throw new Error(
      `Midi Rill ${state.transaction.kind} ${state.transaction.id} is incomplete (phase ${state.transaction.phase}). ` +
        `Run "rill midi rollback" to restore the previous version before using Midi Rill.`,
    );
  }
  if (lstatSync(lockPath(home), { throwIfNoEntry: false })) {
    const owner = readLock(home);
    if (owner && pidAlive(owner.pid)) {
      throw new Error(`Another Midi Rill upgrade is running (pid ${owner.pid}, ${owner.kind} ${owner.id})`);
    }
    throw new Error('A Midi Rill upgrade did not finish. Run "rill midi rollback" to recover.');
  }
}

function newId(prefix: string) {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "");
  return `${prefix}-${stamp}-${process.pid}-${Math.random().toString(16).slice(2, 8)}`;
}

function readPluginVersion() {
  try {
    const parsed = JSON.parse(readFileSync(fileURLToPath(new URL("../../midi/plugin.json", import.meta.url)), "utf8")) as { version?: unknown };
    return typeof parsed.version === "string" ? parsed.version : undefined;
  } catch {
    return undefined;
  }
}

function readInstalledVersion(prefix: string) {
  try {
    const parsed = JSON.parse(readFileSync(join(prefix, "lib/node_modules/@earendil-works/pi-roam/package.json"), "utf8")) as { version?: unknown };
    return typeof parsed.version === "string" ? parsed.version : undefined;
  } catch {
    return undefined;
  }
}

export type LiveManagedPlugin = {
  record: ManagedPluginRecord;
  catalog: SupportedPlugin;
  packageDir: string;
  enabled: boolean;
};

function pluginSwitchOn(data: string, pluginName: string) {
  const dbPath = join(data, "server/store.sqlite");
  if (!lstatSync(dbPath, { throwIfNoEntry: false })?.isFile()) return true;
  try {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const table = "pi.plugin-state.store:pi.plugin-state.switches";
      const exists = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
      if (!exists) return true;
      const row = db.prepare(`SELECT "on" AS onState FROM "${table}" WHERE plugin = ?`).get(pluginName) as { onState?: number } | undefined;
      return row?.onState !== 0;
    } finally {
      db.close();
    }
  } catch {
    return true;
  }
}

export function readLiveManagedPlugins(home: string): LiveManagedPlugin[] {
  const data = join(home, ".rill/roam");
  if (!lstatSync(data, { throwIfNoEntry: false })?.isDirectory()) return [];
  const validated = validateManagedPluginState(data);
  return validated.entries.map(({ record, catalog, packageDir }) => ({
    record,
    catalog,
    packageDir,
    enabled: pluginSwitchOn(data, record.pluginName),
  }));
}

export function managedRehearsalSeeds(home: string) {
  return readLiveManagedPlugins(home)
    .filter((plugin) => plugin.enabled)
    .map((plugin) => ({ id: plugin.record.id, pluginName: plugin.record.pluginName, packageDir: plugin.packageDir }));
}

type ActiveInfo = {
  version: string;
  patchRoot: string;
  manifest: PatchManifest;
  manifestHash: string;
};

function readActiveInfo(home: string, ready: boolean): ActiveInfo {
  const prefix = officialPrefix(home);
  if (!lstatSync(join(prefix, "bin/pi-roam"), { throwIfNoEntry: false })) {
    throw new Error(`Install @earendil-works/pi-roam with npm install -g --prefix "${prefix}" @earendil-works/pi-roam`);
  }
  const version = readInstalledVersion(prefix);
  if (!version) throw new Error(`Unexpected Pi Roam installation at ${prefix}`);
  const patchRoot = resolvePatchRoot({ prefix, home });
  const patch = readPatchManifest(patchRoot);
  if (patch.manifest.version !== version) {
    throw new Error(`Incompatible @earendil-works/pi-roam release ${version}: patch targets ${patch.manifest.version}`);
  }
  if (ready) verifyRoamPatch({ home, patchRoot });
  return { version, patchRoot, manifest: patch.manifest, manifestHash: patch.hash };
}

type RuntimePaths = { root: string; data: string; childHome: string; tmp: string };

function liveRuntime(home: string) {
  const paths = prepareRoamData(home);
  checkVaultDirectories(paths.root);
  checkDevicePolicy();
  checkConfig(paths.data);
  const staged = verifyRoamPatch({ home });
  const env = buildRoamEnvironment(paths, home);
  verifyRoamPaths(staged.bin, env, paths.data);
  return { paths, staged, env };
}

function runtimeEnvironment(home: string) {
  const root = join(home, ".rill");
  const data = join(root, "roam");
  if (!lstatSync(data, { throwIfNoEntry: false })?.isDirectory()) return undefined;
  const paths: RuntimePaths = { root, data, childHome: join(data, "home"), tmp: join(data, "tmp") };
  return { paths, env: buildRoamEnvironment(paths, home) };
}

function parseStatusPort(output: string) {
  const match = /^\s*port\s+(\d+)\s*$/m.exec(output);
  return match ? Number(match[1]) : undefined;
}

function runStatus(bin: string, env: NodeJS.ProcessEnv, data: string) {
  const result = spawnSync(bin, ["status", "--dir", data], { env, encoding: "utf8", timeout: 30_000, maxBuffer: 4 * 1024 * 1024 });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  return { running: result.status === 0, port: parseStatusPort(result.stdout ?? ""), output };
}

function runStop(bin: string, env: NodeJS.ProcessEnv, data: string) {
  const result = spawnSync(bin, ["stop", "--dir", data, "--wait", "5"], { env, encoding: "utf8", timeout: 30_000, maxBuffer: 4 * 1024 * 1024 });
  return result.status === 0;
}

function inspectPluginList(bin: string, env: NodeJS.ProcessEnv, data: string) {
  const listed = spawnSync(bin, ["plugin", "list", "--dir", data, "--json"], { env, encoding: "utf8", timeout: 60_000, maxBuffer: 16 * 1024 * 1024 });
  if (listed.status !== 0) throw new Error("Midi Rill plugin list failed after startup");
  let plugins: { name?: string; state?: string; switch?: { kind?: string; on?: boolean } }[];
  try {
    plugins = (JSON.parse(listed.stdout) as { plugins?: typeof plugins }).plugins ?? [];
  } catch {
    throw new Error("Midi Rill plugin list did not return JSON after startup");
  }
  for (const entry of plugins) {
    if (entry.state === "failed" || entry.state === "error") {
      throw new Error(`Plugin ${entry.name ?? "unknown"} failed to load after startup`);
    }
  }
  const plugin = plugins.find((entry) => entry.name === "rill.midi");
  if (!plugin) throw new Error("Rill plugin rill.midi did not load after startup");
  if (plugin.state === "refused" || plugin.state === "error" || (plugin.switch?.on === true && plugin.state !== "loaded")) {
    throw new Error(`Rill plugin rill.midi is not loaded after startup (state ${plugin.state ?? "unknown"})`);
  }
  const managed = validateManagedPluginState(data).entries;
  for (const { record } of managed) {
    const entry = plugins.find((candidate) => candidate.name === record.pluginName);
    if (!entry) {
      throw new Error(`Managed plugin ${record.pluginName} (${record.id}) did not load after startup`);
    }
    const on = entry.switch?.on !== false;
    if (on && entry.state !== "loaded") {
      throw new Error(`Managed plugin ${record.pluginName} (${record.id}) is not loaded after startup (state ${entry.state ?? "unknown"})`);
    }
  }
}

export async function startAndVerifyService(options: { home: string; port: number; expectedVersion: string }) {
  const { home, port, expectedVersion } = options;
  const runtime = liveRuntime(home);
  if (runtime.staged.manifest.version !== expectedVersion) {
    throw new Error(`Active installation is ${runtime.staged.manifest.version}, expected ${expectedVersion}`);
  }
  const started = spawnSync(runtime.staged.bin, ["start", "--dir", runtime.paths.data, "--port", String(port), "--host", "127.0.0.1"], {
    env: runtime.env,
    stdio: ["ignore", "ignore", "pipe"],
    timeout: 60_000,
  });
  if (started.error) throw new Error(`Midi Rill start did not run: ${started.error.message}`);
  if (started.status !== 0) throw new Error(`Midi Rill server failed to start on port ${port} (exit ${started.status})`);
  if (!(await waitForHttp(port, 30_000))) throw new Error(`Midi Rill server did not answer loopback HTTP 200 on port ${port}`);
  const status = runStatus(runtime.staged.bin, runtime.env, runtime.paths.data);
  if (!status.running || status.port !== port) throw new Error("Midi Rill status did not report the started server");
  verifyLiveDatabases(home);
  inspectPluginList(runtime.staged.bin, runtime.env, runtime.paths.data);
  return { bin: runtime.staged.bin, env: runtime.env, paths: runtime.paths, port };
}

function inspectActiveService(home: string) {
  const runtime = liveRuntime(home);
  const status = runStatus(runtime.staged.bin, runtime.env, runtime.paths.data);
  return { ...runtime, running: status.running, port: status.port };
}

type PreparedCandidate = {
  release: ReleaseInfo;
  kind: "upgrade" | "reinstall";
  stagingDir: string;
  candidate: InstalledCandidate;
  patch: {
    ok: boolean;
    issues: PatchIssue[];
    root?: string;
    manifest?: PatchManifest;
    hash?: string;
  };
  report: Awaited<ReturnType<typeof checkCandidateCompatibility>>;
  patchedPrefix?: string;
  patchedBin?: string;
};

function candidatePatchCheck(candidateOfficialPrefix: string, version: string, referencePaths: string[]) {
  const root = patchRootForVersion(version);
  if (!lstatSync(join(root, "manifest.json"), { throwIfNoEntry: false })?.isFile()) {
    const available = availablePatchVersions();
    const paths = referencePaths.length ? referencePaths : [];
    const detail = paths.length ? `: ${paths.join(", ")}` : "";
    return {
      ok: false,
      issues: [{
        kind: "version" as const,
        path: "manifest.json",
        message:
          `No reviewed patch for @earendil-works/pi-roam ${version}: patches/pi-roam/${version} is missing` +
          (available.length ? ` (reviewed: ${available.join(", ")})` : "") +
          `. Review and regenerate ${paths.length} patch files and both generated server/worker bundle replacements${detail}`,
      }],
    };
  }
  try {
    const patch = readPatchManifest(root);
    const report = checkPatchCompatibility({ officialPrefix: candidateOfficialPrefix, manifest: patch.manifest, patchRoot: patch.root });
    return { ok: report.ok, issues: report.issues, root: patch.root, manifest: patch.manifest, hash: patch.hash };
  } catch (error) {
    return { ok: false, issues: [{ kind: "layout" as const, path: "manifest.json", message: (error as Error).message }] };
  }
}

async function prepareCandidate(options: {
  home: string;
  env: NodeJS.ProcessEnv;
  active: ActiveInfo;
  stagingParent: string;
  id: string;
}): Promise<PreparedCandidate> {
  const { home, env, active, stagingParent, id } = options;
  mkdirSync(stagingParent, { recursive: true, mode: 0o700 });
  privateDirectory(stagingParent);
  const release = queryOfficialRelease(env);
  const comparison = compareVersions(release.version, active.version);
  if (comparison < 0) {
    throw new Error(`Published @earendil-works/pi-roam ${release.version} is older than the installed ${active.version}; refuse to downgrade`);
  }
  const kind = comparison === 0 ? "reinstall" : "upgrade";
  const stagingDir = join(stagingParent, id);
  mkdirSync(stagingDir, { mode: 0o700 });
  privateDirectory(stagingDir);
  const candidate = await installCandidate({ release, officialPrefix: join(stagingDir, "official"), stagingDir, env });
  const patch = candidatePatchCheck(candidate.prefix, release.version, active.manifest.files.map((file) => file.path));
  let patchedPrefix: string | undefined;
  let patchedBin: string | undefined;
  if (patch.ok && patch.root && patch.manifest && patch.hash) {
    patchedPrefix = join(stagingDir, "patched");
    applyRoamPatch({ officialPrefix: candidate.prefix, targetPrefix: patchedPrefix, patchRoot: patch.root });
    patchedBin = join(patchedPrefix, "bin/pi-roam");
  }
  const data = join(home, ".rill/roam");
  const liveManaged = readLiveManagedPlugins(home);
  const managedPlugins = liveManaged.map((plugin) => compatibilityInputForRecord(data, plugin.record, plugin.catalog));
  const rehearsalManagedPlugins = liveManaged
    .filter((plugin) => plugin.enabled)
    .map((plugin) => ({ id: plugin.record.id, pluginName: plugin.record.pluginName, packageDir: plugin.packageDir }));
  const report = await checkCandidateCompatibility({
    candidate,
    stagingDir,
    env,
    rehearsalBin: patchedBin,
    skipRehearsal: !patch.ok,
    managedPlugins,
    rehearsalManagedPlugins,
  });
  return { release, kind, stagingDir, candidate, patch, report, patchedPrefix, patchedBin };
}

function summarizePreparation(prepared: PreparedCandidate, active: ActiveInfo) {
  const checks: CheckEntry[] = [];
  checks.push({
    area: "patch",
    ok: prepared.patch.ok,
    detail: prepared.patch.ok
      ? `${prepared.patch.manifest?.files.length ?? 0} files compatible, including server/worker bundle replacements`
      : prepared.patch.issues[0]?.message ?? "Patch compatibility failed",
  });
  checks.push(...prepared.report.checks);
  const issues: CompatibilityIssue[] = [
    ...prepared.patch.issues.map((issue) => ({
      area: "patch",
      message: issue.expected && issue.actual ? `${issue.path}: ${issue.message} (expected ${issue.expected}, actual ${issue.actual})` : `${issue.path}: ${issue.message}`,
    })),
    ...prepared.report.issues,
  ];
  const ok = prepared.patch.ok && prepared.report.ok;
  const reinstall = prepared.kind === "reinstall";
  const message = ok
    ? reinstall
      ? `No newer official release is published; ${prepared.release.version} passed the independent reinstall check. No cross-version migration was performed.`
      : `Candidate @earendil-works/pi-roam ${prepared.release.version} passed compatibility checks.`
    : `Candidate @earendil-works/pi-roam ${prepared.release.version} is not compatible; the current installation was not changed.`;
  return { ok, checks, issues, message, kind: prepared.kind };
}

function cleanupStaging(home: string, id: string) {
  const dir = join(upgradeDirectory(home), "staging", id);
  rmSync(dir, { recursive: true, force: true });
}

type SwapPaths = {
  nextOfficial: string;
  nextPatched: string;
  oldOfficial: string;
  oldPatched: string;
};

function swapPathsFor(home: string, id: string): SwapPaths {
  const parent = join(home, ".local/share");
  return {
    nextOfficial: join(parent, `.rill-midi-next-official-${id}`),
    nextPatched: join(parent, `.rill-midi-next-patched-${id}`),
    oldOfficial: join(parent, `.rill-midi-old-official-${id}`),
    oldPatched: join(parent, `.rill-midi-old-patched-${id}`),
  };
}

function prepareSwap(home: string, id: string, prepared: PreparedCandidate): SwapPaths {
  if (!prepared.patchedPrefix || !prepared.patchedBin) throw new Error("Prepared candidate has no patched copy");
  mkdirSync(join(home, ".local/share"), { recursive: true });
  const paths = swapPathsFor(home, id);
  for (const path of [paths.nextOfficial, paths.nextPatched]) {
    if (lstatSync(path, { throwIfNoEntry: false })) throw new Error(`Refusing to overwrite an existing swap directory: ${path}`);
  }
  cpSync(prepared.candidate.prefix, paths.nextOfficial, { recursive: true, verbatimSymlinks: true });
  cpSync(prepared.patchedPrefix, paths.nextPatched, { recursive: true, verbatimSymlinks: true });
  const version = readInstalledVersion(paths.nextOfficial);
  const marker = readStageMarker(paths.nextPatched);
  if (version !== prepared.release.version || !marker || marker.version !== prepared.release.version) {
    throw new Error("Prepared swap directory does not match the checked candidate");
  }
  return paths;
}

function removeIfExists(path: string | undefined) {
  if (path && lstatSync(path, { throwIfNoEntry: false })) rmSync(path, { recursive: true, force: true });
}

function cleanupSwap(swap: SwapPaths | undefined) {
  if (!swap) return;
  removeIfExists(swap.nextOfficial);
  removeIfExists(swap.nextPatched);
  removeIfExists(swap.oldOfficial);
  removeIfExists(swap.oldPatched);
}

function performSwitch(home: string, swap: SwapPaths) {
  const activeOfficial = officialPrefix(home);
  const activePatched = stagedPrefix(home);
  if (!lstatSync(activeOfficial, { throwIfNoEntry: false }) || !lstatSync(activePatched, { throwIfNoEntry: false })) {
    throw new Error("Active Midi Rill program is missing before the switch");
  }
  renameSync(activeOfficial, swap.oldOfficial);
  try {
    renameSync(swap.nextOfficial, activeOfficial);
  } catch (error) {
    renameSync(swap.oldOfficial, activeOfficial);
    throw error;
  }
  renameSync(activePatched, swap.oldPatched);
  try {
    renameSync(swap.nextPatched, activePatched);
  } catch (error) {
    renameSync(swap.oldPatched, activePatched);
    renameSync(activeOfficial, swap.nextOfficial);
    renameSync(swap.oldOfficial, activeOfficial);
    throw error;
  }
}

function cleanupTransactionPaths(home: string, id: string) {
  cleanupStaging(home, id);
  const swap = swapPathsFor(home, id);
  cleanupSwap(swap);
}

function backupPathFor(home: string, id: string) {
  return join(backupsDirectory(home), id);
}

async function stopCurrentForRecovery(home: string, backupId?: string) {
  let wasRunning = false;
  let port: number | undefined;
  const candidates: { bin: string; env: NodeJS.ProcessEnv; data: string }[] = [];
  try {
    const runtime = liveRuntime(home);
    candidates.push({ bin: runtime.staged.bin, env: runtime.env, data: runtime.paths.data });
  } catch {
    // The active copy may be in the middle of a switch; try the backup's binary or the runtime environment.
  }
  if (backupId) {
    const backupBin = join(backupPathFor(home, backupId), "program/patched/bin/pi-roam");
    const runtime = runtimeEnvironment(home);
    if (lstatSync(backupBin, { throwIfNoEntry: false }) && runtime) {
      candidates.push({ bin: backupBin, env: runtime.env, data: runtime.paths.data });
    }
  }
  const runtime = runtimeEnvironment(home);
  if (runtime && candidates.length === 0) {
    const activeBin = stagedPrefix(home) + "/bin/pi-roam";
    if (lstatSync(activeBin, { throwIfNoEntry: false })) candidates.push({ bin: activeBin, env: runtime.env, data: runtime.paths.data });
  }
  for (const candidate of candidates) {
    let status: ReturnType<typeof runStatus>;
    try {
      status = runStatus(candidate.bin, candidate.env, candidate.data);
    } catch {
      continue;
    }
    if (!status.running) continue;
    wasRunning = true;
    port = status.port;
    runStop(candidate.bin, candidate.env, candidate.data);
    const after = runStatus(candidate.bin, candidate.env, candidate.data);
    if (after.running) {
      spawnSync(candidate.bin, ["stop", "--dir", candidate.data, "--wait", "1"], { env: candidate.env, timeout: 15_000 });
      const again = runStatus(candidate.bin, candidate.env, candidate.data);
      if (again.running) throw new Error("Midi Rill server did not stop");
    }
    break;
  }
  return { wasRunning, port };
}

function activeStateFromBackup(manifest: { source: { officialVersion: string; patchVersion: string; patchManifest: string; pluginVersion: string } }) {
  return {
    version: manifest.source.officialVersion,
    patchVersion: manifest.source.patchVersion,
    patchManifest: manifest.source.patchManifest,
    pluginVersion: manifest.source.pluginVersion,
    restoredAt: new Date().toISOString(),
  };
}

async function recoverFailedSwitch(options: {
  home: string;
  tx: UpgradeTransaction;
  backupId: string;
  error: Error;
  swap?: SwapPaths;
  stagingId: string;
}): Promise<never> {
  const { home, tx, backupId, error, swap, stagingId } = options;
  const backupDir = backupPathFor(home, backupId);
  const failure = error.message;
  await stopCurrentForRecovery(home, backupId);
  const archiveId = newId("failed");
  const archiveDir = join(archivesDirectory(home), archiveId);
  mkdirSync(archivesDirectory(home), { recursive: true, mode: 0o700 });
  try {
    createBackupSnapshot({ home, dest: archiveDir, id: archiveId, kind: "failed-upgrade", requireHealthy: false });
  } catch (archiveError) {
    const message =
      `${failure}\nThe post-upgrade state could not be archived (${(archiveError as Error).message}); ` +
      `the previous version was not restored automatically. The backup remains at ${backupDir}. ` +
      `Run "rill midi rollback" after checking the profile.`;
    updateState(home, (state) => ({
      ...state,
      last: {
        id: tx.id, kind: tx.kind, status: "failed", fromVersion: tx.fromVersion, toVersion: tx.toVersion,
        backupId, message, completedAt: new Date().toISOString(),
        recovery: `Run "rill midi rollback" to restore from ${backupDir}`,
      },
    }));
    throw new Error(message);
  }
  try {
    restoreBackup(backupDir, home);
    verifyRoamPatch({ home });
    verifyLiveDatabases(home);
  } catch (restoreError) {
    const message =
      `${failure}\nAutomatic rollback failed: ${(restoreError as Error).message}. ` +
      `The backup remains at ${backupDir}; post-upgrade state is preserved at ${archiveDir}. Run "rill midi rollback".`;
    updateState(home, (state) => ({
      ...state,
      last: {
        id: tx.id, kind: tx.kind, status: "failed", fromVersion: tx.fromVersion, toVersion: tx.toVersion,
        backupId, archive: archiveDir, message, completedAt: new Date().toISOString(),
        recovery: `Run "rill midi rollback" to restore from ${backupDir}`,
      },
    }));
    throw new Error(message);
  }
  const manifest = verifyBackup(backupDir).manifest!;
  let serviceNote = "";
  let port = tx.port;
  let running = false;
  if (tx.wasRunning) {
    try {
      const startPort = port ?? (await reservePort());
      const health = await startAndVerifyService({ home, port: startPort, expectedVersion: manifest.source.officialVersion });
      running = true;
      port = health.port;
    } catch (startError) {
      serviceNote = ` The previous service did not restart: ${(startError as Error).message}.`;
    }
  }
  const message =
    `${failure}\nThe previous version ${manifest.source.officialVersion} was restored from ${backupDir}. ` +
    `Post-upgrade state is preserved at ${archiveDir}.${serviceNote}`;
  updateState(home, (state) => ({
    ...state,
    active: activeStateFromBackup(manifest),
    transaction: undefined,
    last: {
      id: tx.id, kind: tx.kind, status: "failed", fromVersion: tx.fromVersion, toVersion: tx.toVersion,
      backupId, archive: archiveDir, message, completedAt: new Date().toISOString(),
      recovery: `Previous version restored automatically; post-upgrade state preserved at ${archiveDir}`,
    },
  }));
  cleanupSwap(swap);
  cleanupStaging(home, stagingId);
  void running;
  throw new Error(message);
}

export async function checkMidiUpgrade(options: { home: string; env?: NodeJS.ProcessEnv }): Promise<MidiUpgradeCheckResult> {
  const home = options.home;
  const env = options.env ?? process.env;
  assertNoIncompleteUpgrade(home);
  const id = newId("check");
  const releaseLock = acquireLock(home, { pid: process.pid, id, kind: "check", startedAt: new Date().toISOString() }, false);
  try {
    const active = readActiveInfo(home, true);
    const stagingParent = join(upgradeDirectory(home), "staging");
    const prepared = await prepareCandidate({ home, env, active, stagingParent, id });
    const summary = summarizePreparation(prepared, active);
    return {
      ok: summary.ok,
      currentVersion: active.version,
      latestVersion: prepared.release.version,
      kind: summary.ok ? summary.kind : "none",
      message: summary.message,
      checks: summary.checks,
      issues: summary.issues,
      patchIssues: prepared.patch.issues,
    };
  } finally {
    cleanupStaging(home, id);
    releaseLock();
  }
}

export async function upgradeMidi(options: { home: string; env?: NodeJS.ProcessEnv }): Promise<MidiUpgradeResult> {
  const home = options.home;
  const env = options.env ?? process.env;
  const id = newId("upgrade");
  assertNoIncompleteUpgrade(home);
  const releaseLock = acquireLock(home, { pid: process.pid, id, kind: "upgrade", startedAt: new Date().toISOString() }, false);
  let tx: UpgradeTransaction | undefined;
  let swap: SwapPaths | undefined;
  let prepared: PreparedCandidate | undefined;
  try {
    const active = readActiveInfo(home, true);
    tx = {
      id,
      kind: "upgrade",
      phase: "staging",
      fromVersion: active.version,
      toVersion: active.version,
      startedAt: new Date().toISOString(),
      pid: process.pid,
    };
    updateState(home, (state) => ({ ...state, transaction: tx }));
    const update = (change: Partial<UpgradeTransaction>) => {
      tx = { ...tx!, ...change };
      updateState(home, (state) => ({ ...state, transaction: tx }));
    };
    const stagingParent = join(upgradeDirectory(home), "staging");
    prepared = await prepareCandidate({ home, env, active, stagingParent, id });
    const summary = summarizePreparation(prepared, active);
    if (!summary.ok || !prepared.patchedPrefix || !prepared.patchedBin) {
      const details = summary.issues.map((issue) => `- ${issue.area}: ${issue.message}`).join("\n");
      const message = `${summary.message}\n${details}`;
      updateState(home, (state) => ({
        ...state,
        transaction: undefined,
        last: {
          id, kind: prepared!.kind, status: "rejected", fromVersion: active.version, toVersion: prepared!.release.version,
          message, completedAt: new Date().toISOString(),
        },
      }));
      throw new Error(message);
    }
    update({ kind: prepared.kind, toVersion: prepared.release.version, phase: "checked" });
    swap = prepareSwap(home, id, prepared);
    const service = inspectActiveService(home);
    update({ wasRunning: service.running, ...(service.port === undefined ? {} : { port: service.port }) });
    if (service.running) {
      const stopped = runStop(service.staged.bin, service.env, service.paths.data);
      if (!stopped) throw new Error("Midi Rill service did not stop; the switch was not started");
      const after = runStatus(service.staged.bin, service.env, service.paths.data);
      if (after.running) throw new Error("Midi Rill service is still running; the switch was not started");
    }
    update({ phase: "stopped" });
    const backupId = newId("backup");
    const backupDir = backupPathFor(home, backupId);
    mkdirSync(backupsDirectory(home), { recursive: true, mode: 0o700 });
    let backupCreated = false;
    try {
      createBackupSnapshot({ home, dest: backupDir, id: backupId, kind: "upgrade-backup", targetVersion: prepared.release.version, requireHealthy: true });
      backupCreated = true;
    } finally {
      if (!backupCreated) removeIfExists(backupDir);
    }
    update({ phase: "backed_up", backupId });
    update({ phase: "switching" });
    performSwitch(home, swap);
    verifyRoamPatch({ home });
    update({ phase: "switched" });
    const healthPort = service.running && service.port !== undefined ? service.port : await reservePort();
    update({ phase: "verifying", port: healthPort });
    const health = await startAndVerifyService({ home, port: healthPort, expectedVersion: prepared.release.version });
    if (!service.running) {
      const stopped = runStop(health.bin, health.env, health.paths.data);
      if (!stopped) throw new Error("The verified candidate did not stop after the health check");
    }
    cleanupSwap(swap);
    swap = undefined;
    cleanupStaging(home, id);
    const activeState = {
      version: prepared.release.version,
      patchVersion: prepared.patch.manifest?.version ?? prepared.release.version,
      patchManifest: prepared.patch.hash ?? "unknown",
      pluginVersion: readPluginVersion(),
      integrity: prepared.release.integrity,
      installedAt: new Date().toISOString(),
      previousBackupId: backupId,
    };
    const message =
      prepared.kind === "reinstall"
        ? `Reinstalled and verified @earendil-works/pi-roam ${prepared.release.version}` +
          `${service.running ? ` on port ${health.port}` : " and left it stopped as before"}. ` +
          "No newer official release is published, so no cross-version migration was performed."
        : `Upgraded @earendil-works/pi-roam ${active.version} to ${prepared.release.version}` +
          `${service.running ? ` on port ${health.port}` : " and left it stopped as before"}. ` +
          `The previous version and data are preserved at ${backupDir}.`;
    updateState(home, (state) => ({
      ...state,
      active: activeState,
      transaction: undefined,
      last: {
        id, kind: prepared!.kind, status: "completed", fromVersion: active.version, toVersion: prepared!.release.version,
        backupId, message, completedAt: new Date().toISOString(),
      },
    }));
    return {
      kind: prepared.kind,
      fromVersion: active.version,
      toVersion: prepared.release.version,
      backupId,
      backupDir,
      wasRunning: service.running,
      port: service.running ? health.port : undefined,
      message,
      checks: summary.checks,
    };
  } catch (error) {
    const err = error as Error;
    const state = readUpgradeState(home);
    const currentTx = tx ?? state?.transaction;
    if (currentTx && currentTx.backupId && ["switching", "switched", "verifying"].includes(currentTx.phase)) {
      return await recoverFailedSwitch({ home, tx: currentTx, backupId: currentTx.backupId, error: err, swap, stagingId: id });
    }
    if (currentTx) {
      let serviceNote = "";
      if (currentTx.wasRunning && !["switching", "switched", "verifying"].includes(currentTx.phase)) {
        try {
          const runtime = liveRuntime(home);
          const status = runStatus(runtime.staged.bin, runtime.env, runtime.paths.data);
          if (!status.running) {
            const startPort = currentTx.port ?? (await reservePort());
            await startAndVerifyService({ home, port: startPort, expectedVersion: currentTx.fromVersion });
            serviceNote = ` The previous service was restored on port ${startPort}.`;
          }
        } catch (restartError) {
          serviceNote = ` The previous service did not restart: ${(restartError as Error).message}.`;
        }
      }
      const statusValue = currentTx.phase === "staging" || currentTx.phase === "checked" ? "rejected" : "failed";
      const message = `${err.message}${serviceNote}`;
      updateState(home, (latest) => ({
        ...latest,
        transaction: undefined,
        last: {
          id: currentTx.id, kind: currentTx.kind, status: statusValue,
          fromVersion: currentTx.fromVersion, toVersion: currentTx.toVersion,
          ...(currentTx.backupId === undefined ? {} : { backupId: currentTx.backupId }),
          message, completedAt: new Date().toISOString(),
        },
      }));
    } else {
      try {
        updateState(home, (latest) => ({
          ...latest,
          last: {
            id, kind: "upgrade", status: "rejected",
            fromVersion: latest.active?.version ?? "unknown", toVersion: "unknown",
            message: err.message, completedAt: new Date().toISOString(),
          },
        }));
      } catch {
        // The active installation error is reported even if the state record cannot be written.
      }
    }
    cleanupSwap(swap);
    cleanupStaging(home, id);
    throw err;
  } finally {
    releaseLock();
  }
}

function listCompleteBackups(home: string) {
  const dir = backupsDirectory(home);
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return [];
  const results: { id: string; createdAt: string; fromVersion: string; path: string }[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const verification = verifyBackup(path);
    if (verification.ok && verification.manifest) {
      results.push({
        id: verification.manifest.id,
        createdAt: verification.manifest.createdAt,
        fromVersion: verification.manifest.source.officialVersion,
        path,
      });
    }
  }
  return results.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
}

async function restartIfNeeded(options: {
  home: string;
  wasRunning: boolean;
  port: number | undefined;
  expectedVersion: string;
}) {
  if (!options.wasRunning) return { running: false, port: undefined, note: "" };
  const startPort = options.port ?? (await reservePort());
  try {
    const health = await startAndVerifyService({ home: options.home, port: startPort, expectedVersion: options.expectedVersion });
    return { running: true, port: health.port, note: ` The previous service is running on port ${health.port}.` };
  } catch (error) {
    return { running: false, port: undefined, note: ` The previous service did not start: ${(error as Error).message}.` };
  }
}

export async function rollbackMidi(options: { home: string; env?: NodeJS.ProcessEnv; backupId?: string }): Promise<MidiRollbackResult> {
  const home = options.home;
  const id = newId("rollback");
  const releaseLock = acquireLock(home, { pid: process.pid, id, kind: "rollback", startedAt: new Date().toISOString() }, true);
  try {
    const state = readUpgradeState(home);
    const interrupted = state?.transaction;
    const installedVersion = readInstalledVersion(officialPrefix(home)) ?? state?.active?.version ?? "unknown";
    const activeVersion = interrupted?.kind === "rollback" ? interrupted.fromVersion : installedVersion;
    if (interrupted && interrupted.kind !== "rollback" &&
      ["staging", "checked", "stopped", "backed_up"].includes(interrupted.phase)) {
      // The switch had not started: the old program and profile are still in place.
      const runtime = liveRuntime(home);
      const status = runStatus(runtime.staged.bin, runtime.env, runtime.paths.data);
      let port = status.port ?? interrupted.port;
      let running = status.running;
      let serviceError: string | undefined;
      if (interrupted.wasRunning && !status.running) {
        const restarted = await restartIfNeeded({
          home, wasRunning: true, port: interrupted.port, expectedVersion: interrupted.fromVersion,
        });
        port = restarted.port;
        running = restarted.running;
        if (!restarted.running) serviceError = restarted.note.trim();
      }
      cleanupTransactionPaths(home, interrupted.id);
      const backupId = interrupted.backupId ?? "(no backup was needed before the switch)";
      const backupDir = interrupted.backupId ? backupPathFor(home, interrupted.backupId) : "(none)";
      const pluginOperation = interrupted.kind === "plugin-install" || interrupted.kind === "plugin-update";
      const message =
        pluginOperation
          ? `Interrupted ${interrupted.kind} ${interrupted.id} was cleared before the switch; the installed plugin state is intact.` +
            (running ? ` The service is running on port ${port ?? "the saved port"}.` : serviceError ? ` ${serviceError}` : "")
          : `Interrupted ${interrupted.kind} ${interrupted.id} was cleared before the switch; the previous version ${interrupted.fromVersion} is intact.` +
            (running ? ` The service is running on port ${port ?? "the saved port"}.` : serviceError ? ` ${serviceError}` : "");
      updateState(home, (latest) => ({
        ...latest,
        transaction: undefined,
        last: {
          id: interrupted.id, kind: interrupted.kind, status: "rolled_back",
          fromVersion: interrupted.fromVersion, toVersion: interrupted.toVersion,
          ...(interrupted.backupId === undefined ? {} : { backupId: interrupted.backupId }),
          message, completedAt: new Date().toISOString(),
          ...(serviceError ? { recovery: serviceError } : {}),
        },
      }));
      return {
        fromVersion: activeVersion,
        restoredVersion: interrupted.fromVersion,
        backupId,
        backupDir,
        archiveDir: "(not needed; the profile was not switched)",
        wasRunning: running,
        port,
        ...(serviceError ? { serviceError } : {}),
        message,
      };
    }
    const chosenBackup =
      options.backupId ??
      interrupted?.backupId ??
      state?.active?.previousBackupId ??
      state?.last?.backupId ??
      listCompleteBackups(home).find((backup) => backup.fromVersion !== activeVersion)?.id;
    if (options.backupId && !/^[A-Za-z0-9._-]+$/.test(options.backupId)) throw new Error("Invalid backup identifier");
    if (!chosenBackup) throw new Error("No completed Midi Rill upgrade backup is available to roll back to");
    const backupDir = backupPathFor(home, chosenBackup);
    const verification = verifyBackup(backupDir);
    if (!verification.ok || !verification.manifest) {
      throw new Error(`Backup verification failed for ${chosenBackup}: ${verification.issues.join("; ")}`);
    }
    const manifest = verification.manifest;
    const rollbackTransaction: UpgradeTransaction = {
      id, kind: "rollback", phase: "restoring", fromVersion: activeVersion, toVersion: manifest.source.officialVersion,
      backupId: chosenBackup, startedAt: new Date().toISOString(), pid: process.pid,
    };
    updateState(home, (latest) => ({ ...latest, transaction: rollbackTransaction }));
    const stopped = await stopCurrentForRecovery(home, chosenBackup);
    const wasRunning = interrupted?.wasRunning ?? stopped.wasRunning;
    const savedPort = interrupted?.port ?? stopped.port;
    updateState(home, (latest) => ({
      ...latest,
      transaction: {
        ...rollbackTransaction,
        wasRunning,
        ...(savedPort === undefined ? {} : { port: savedPort }),
      },
    }));
    const archiveId = newId("preserved");
    const archiveDir = join(archivesDirectory(home), archiveId);
    mkdirSync(archivesDirectory(home), { recursive: true, mode: 0o700 });
    try {
      createBackupSnapshot({ home, dest: archiveDir, id: archiveId, kind: "preserved-after-upgrade", requireHealthy: false });
    } catch (error) {
      removeIfExists(archiveDir);
      throw new Error(`Could not preserve the current post-upgrade state; nothing was restored: ${(error as Error).message}`);
    }
    restoreBackup(backupDir, home);
    verifyRoamPatch({ home });
    verifyLiveDatabases(home);
    const restarted = await restartIfNeeded({
      home,
      wasRunning,
      port: savedPort,
      expectedVersion: manifest.source.officialVersion,
    });
    const serviceError = wasRunning && !restarted.running ? restarted.note.trim() : undefined;
    const pluginBackup = manifest.kind === "plugin-install-backup" || manifest.kind === "plugin-update-backup";
    const message =
      (pluginBackup
        ? `Rolled back Midi Rill plugin state using backup ${chosenBackup}; @earendil-works/pi-roam ${manifest.source.officialVersion} was kept from the matching snapshot. `
        : `Rolled back @earendil-works/pi-roam from ${activeVersion} to ${manifest.source.officialVersion} using backup ${chosenBackup}. `) +
      `Post-upgrade state is preserved at ${archiveDir}.` +
      restarted.note;
    updateState(home, (latest) => ({
      ...latest,
      active: activeStateFromBackup(manifest),
      transaction: undefined,
      last: {
        id: interrupted?.id ?? id,
        kind: interrupted?.kind ?? "rollback",
        status: "rolled_back",
        fromVersion: activeVersion,
        toVersion: manifest.source.officialVersion,
        backupId: chosenBackup,
        archive: archiveDir,
        message,
        completedAt: new Date().toISOString(),
        ...(serviceError ? { recovery: serviceError } : {}),
      },
    }));
    cleanupTransactionPaths(home, interrupted?.id ?? id);
    return {
      fromVersion: activeVersion,
      restoredVersion: manifest.source.officialVersion,
      backupId: chosenBackup,
      backupDir,
      archiveDir,
      wasRunning: restarted.running,
      port: restarted.port,
      ...(serviceError ? { serviceError } : {}),
      message,
    };
  } finally {
    releaseLock();
  }
}

export function acquireMidiOperationLock(home: string, kind: string) {
  const id = newId(kind);
  const release = acquireLock(home, { pid: process.pid, id, kind, startedAt: new Date().toISOString() }, false);
  return { id, release };
}

export function changeMidiUpgradeState(home: string, change: (state: UpgradeState) => UpgradeState) {
  updateState(home, change);
}

export function midiBackupPath(home: string, id: string) {
  return backupPathFor(home, id);
}

export function inspectMidiService(home: string) {
  const runtime = liveRuntime(home);
  const status = runStatus(runtime.staged.bin, runtime.env, runtime.paths.data);
  return {
    running: status.running,
    port: status.port,
    bin: runtime.staged.bin,
    env: runtime.env,
    paths: runtime.paths,
  };
}

export async function stopMidiServiceForRecovery(home: string, backupId?: string) {
  return await stopCurrentForRecovery(home, backupId);
}

export function stopMidiService(home: string) {
  const runtime = liveRuntime(home);
  const status = runStatus(runtime.staged.bin, runtime.env, runtime.paths.data);
  if (!status.running) return { running: false, port: status.port };
  const stopped = runStop(runtime.staged.bin, runtime.env, runtime.paths.data);
  if (!stopped) throw new Error("Midi Rill server did not stop");
  const after = runStatus(runtime.staged.bin, runtime.env, runtime.paths.data);
  if (after.running) throw new Error("Midi Rill server is still running");
  return { running: true, port: status.port, bin: runtime.staged.bin, env: runtime.env, data: runtime.paths.data };
}

function formatChecks(result: MidiUpgradeCheckResult) {
  const lines = [
    `Current: @earendil-works/pi-roam ${result.currentVersion}`,
    `Latest npm release: ${result.latestVersion}`,
  ];
  for (const check of result.checks) lines.push(`${check.ok ? "ok" : "FAILED"} ${check.area}: ${check.detail}`);
  for (const issue of result.issues) lines.push(`issue ${issue.area}: ${issue.message}`);
  lines.push(result.message);
  if (result.kind === "reinstall") {
    lines.push(`Reinstall verification only: ${result.latestVersion} is the latest published release; no cross-version migration was performed.`);
  }
  return lines.join("\n");
}

export async function runMidiUpgradeCommand(command: "upgrade" | "rollback", args: string[], options: { home: string; env?: NodeJS.ProcessEnv }) {
  if (command === "upgrade") {
    if (args.length === 0) {
      const result = await upgradeMidi({ home: options.home, env: options.env });
      console.log(result.message);
      for (const check of result.checks) console.log(`${check.ok ? "ok" : "FAILED"} ${check.area}: ${check.detail}`);
      console.log(`Backup: ${result.backupDir}`);
      return;
    }
    if (args.length === 1 && args[0] === "--check") {
      const result = await checkMidiUpgrade({ home: options.home, env: options.env });
      console.log(formatChecks(result));
      if (!result.ok) process.exitCode = 1;
      return;
    }
    throw new Error("Usage: rill midi upgrade [--check]");
  }
  let backupId: string | undefined;
  if (args.length === 2 && args[0] === "--backup") {
    backupId = args[1];
  } else if (args.length !== 0) {
    throw new Error("Usage: rill midi rollback [--backup ID]");
  }
  const result = await rollbackMidi({ home: options.home, backupId, env: options.env });
  console.log(result.message);
  console.log(`Backup used: ${result.backupDir}`);
  console.log(`Post-upgrade state preserved at: ${result.archiveDir}`);
  if (result.serviceError) process.exitCode = 1;
}
