import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  createBackupSnapshot,
  restoreBackup,
  verifyBackup,
  verifyLiveDatabases,
} from "./midi-backup.ts";
import {
  compareVersions,
  precheckManagedPluginSource,
  waitForHttp,
  type CompatibilityIssue,
} from "./midi-compat.ts";
import {
  findSupportedPlugin,
  pluginInstallSource,
  pluginRequest,
  pluginSourceKey,
  readNativePluginRecord,
  readManagedPluginRegistry,
  SUPPORTED_PLUGINS,
  validateManagedPluginState,
  writeManagedPluginRegistry,
  type ManagedPluginRecord,
  type SupportedPlugin,
} from "./midi-managed.ts";
import { officialPrefix, verifyRoamPatch } from "./midi-patch.ts";
import { privateDirectory } from "./midi-profile.ts";
import {
  acquireMidiOperationLock,
  changeMidiUpgradeState,
  inspectMidiService,
  midiBackupPath,
  readUpgradeState,
  startAndVerifyService,
  stopMidiService,
  stopMidiServiceForRecovery,
  type UpgradeLast,
  type UpgradePhase,
  type UpgradeTransaction,
} from "./midi-upgrade.ts";

type RoamPluginRow = {
  name?: string;
  state?: string;
  origin?: string;
  switch?: { kind?: string; on?: boolean };
};

function readRoamVersion(home: string) {
  const path = join(officialPrefix(home), "lib/node_modules/@earendil-works/pi-roam/package.json");
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { version?: unknown };
    return typeof parsed.version === "string" ? parsed.version : "";
  } catch {
    return "";
  }
}

function runNative(bin: string, args: string[], env: NodeJS.ProcessEnv, timeout = 300_000) {
  const result = spawnSync(bin, args, {
    cwd: env.HOME,
    env,
    encoding: "utf8",
    timeout,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) throw new Error(`Pi Roam ${args[0]} did not run: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = `${result.stderr || result.stdout || ""}`.trim().slice(0, 1600);
    throw new Error(`Pi Roam ${args.slice(0, 2).join(" ")} failed (exit ${result.status})${detail ? `: ${detail}` : ""}`);
  }
  return `${result.stdout ?? ""}`.trim();
}

function runPluginList(bin: string, env: NodeJS.ProcessEnv, data: string): RoamPluginRow[] {
  const output = runNative(bin, ["plugin", "list", "--dir", data, "--json"], env, 60_000);
  try {
    const parsed = JSON.parse(output) as { plugins?: RoamPluginRow[] };
    if (!Array.isArray(parsed.plugins)) throw new Error("missing plugins");
    return parsed.plugins;
  } catch {
    throw new Error("Midi Rill plugin list did not return JSON");
  }
}

async function waitForNativeSources(
  bin: string,
  env: NodeJS.ProcessEnv,
  data: string,
  sourceKey: string,
  timeoutMs = 30_000,
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const output = runNative(bin, ["plugin", "sources", "--dir", data, "--json"], env, 30_000);
      const parsed = JSON.parse(output) as { sources?: { source?: string }[] };
      if (Array.isArray(parsed.sources) && parsed.sources.some((row) => row.source === sourceKey)) return;
    } catch {
      // The restarted server is still preparing its plugin sources.
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 250));
  }
  throw new Error("Pi Roam did not finish preparing the installed plugin sources");
}

function assertPluginLoaded(plugins: RoamPluginRow[], pluginName: string, enabled: boolean, context: string) {
  for (const entry of plugins) {
    if (entry.state === "failed" || entry.state === "error") {
      throw new Error(`Plugin ${entry.name ?? "unknown"} failed to load ${context}`);
    }
  }
  const rill = plugins.find((entry) => entry.name === "rill.midi");
  if (!rill) throw new Error(`Rill plugin rill.midi did not load ${context}`);
  if (rill.state === "refused" || rill.state === "error" || (rill.switch?.on === true && rill.state !== "loaded")) {
    throw new Error(`Rill plugin rill.midi is not loaded ${context} (state ${rill.state ?? "unknown"})`);
  }
  const managed = plugins.find((entry) => entry.name === pluginName);
  if (!managed) throw new Error(`Managed plugin ${pluginName} did not load ${context}`);
  if (enabled && managed.state !== "loaded") {
    throw new Error(`Managed plugin ${pluginName} is not loaded ${context} (state ${managed.state ?? "unknown"})`);
  }
  return managed;
}

function formatIssues(issues: CompatibilityIssue[]) {
  return issues.map((issue) => `- ${issue.area}: ${issue.message}`).join("\n");
}

function updateTransaction(
  home: string,
  tx: UpgradeTransaction,
  change: Partial<UpgradeTransaction>,
): UpgradeTransaction {
  const next = { ...tx, ...change };
  changeMidiUpgradeState(home, (state) => ({ ...state, transaction: next }));
  return next;
}

function setLast(home: string, last: UpgradeLast) {
  changeMidiUpgradeState(home, (state) => ({ ...state, transaction: undefined, last }));
}

type TransactionKind = "plugin-install" | "plugin-update";

async function runTransaction(options: {
  home: string;
  id: string;
  kind: TransactionKind;
  entry: SupportedPlugin;
  prior?: ManagedPluginRecord;
  priorEnabled?: boolean;
  catalog: readonly SupportedPlugin[];
}): Promise<{ message: string; backupDir: string; plugin: ManagedPluginRecord }> {
  const { home, id, kind, entry, prior, catalog } = options;
  const data = join(home, ".rill/roam");
  const fromVersion = prior?.version ?? "none";
  let tx: UpgradeTransaction = {
    id,
    kind,
    phase: "staging",
    fromVersion,
    toVersion: entry.version,
    startedAt: new Date().toISOString(),
    pid: process.pid,
  };
  changeMidiUpgradeState(home, (state) => ({ ...state, transaction: tx }));
  let backupId: string | undefined;
  let wasRunning = false;
  let savedPort: number | undefined;
  let switching = false;
  try {
    const service = inspectMidiService(home);
    if (!service.running) throw new Error("Midi Rill server is not running; start it with rill midi start before managing plugins");
    wasRunning = true;
    savedPort = service.port;
    const version = readRoamVersion(home);
    const packageRoot = join(officialPrefix(home), "lib/node_modules/@earendil-works/pi-roam");
    const issues = await precheckManagedPluginSource({
      bin: service.bin,
      packageRoot,
      version,
      plugin: entry,
      catalog,
    });
    if (issues.length > 0) {
      const message = `Coordinator ${entry.version} is not compatible with the installed Pi Roam ${version}; nothing was changed.\n${formatIssues(issues)}`;
      setLast(home, {
        id, kind, status: "rejected", fromVersion, toVersion: entry.version,
        message, completedAt: new Date().toISOString(),
      });
      throw new Error(message);
    }
    tx = updateTransaction(home, tx, { phase: "checked", ...(savedPort === undefined ? {} : { port: savedPort }), wasRunning: true });
    stopMidiService(home);
    tx = updateTransaction(home, tx, { phase: "stopped" });
    backupId = `${kind}-backup-${id.replace(/^plugin-(?:install|update)-/, "").slice(0, 40)}`;
    const backupDir = midiBackupPath(home, backupId);
    const backupsRoot = join(home, ".rill/midi-upgrade/backups");
    mkdirSync(backupsRoot, { recursive: true, mode: 0o700 });
    privateDirectory(backupsRoot);
    let created = false;
    try {
      createBackupSnapshot({
        home,
        dest: backupDir,
        id: backupId,
        kind: kind === "plugin-install" ? "plugin-install-backup" : "plugin-update-backup",
        targetVersion: entry.version,
        requireHealthy: true,
      });
      created = true;
    } finally {
      if (!created) rmSync(backupDir, { recursive: true, force: true });
    }
    tx = updateTransaction(home, tx, { phase: "backed_up", backupId });
    const port = savedPort ?? 0;
    if (!port) throw new Error("The running Midi Rill service did not report a port");
    await startAndVerifyService({ home, port, expectedVersion: version });
    const env = inspectMidiService(home).env;
    if (kind === "plugin-update" && prior) {
      await waitForNativeSources(service.bin, env, data, prior.source);
    }
    const before = runPluginList(service.bin, env, data);
    if (prior && options.priorEnabled !== undefined) {
      const current = before.find((row) => row.name === entry.pluginName);
      const currentOn = current?.switch?.on !== false;
      if (currentOn !== options.priorEnabled) {
        runNative(service.bin, ["plugin", options.priorEnabled ? "on" : "off", entry.pluginName, "--dir", data], env, 180_000);
      }
    }
    tx = updateTransaction(home, tx, { phase: "switching" });
    switching = true;
    if (kind === "plugin-update") {
      runNative(service.bin, ["plugin", "remove", prior?.source ?? pluginSourceKey(entry), "--dir", data], env, 300_000);
      runNative(service.bin, ["plugin", "install", pluginInstallSource(entry), "--yes", "--dir", data], env, 300_000);
    } else {
      runNative(service.bin, ["plugin", "install", pluginInstallSource(entry), "--yes", "--dir", data], env, 300_000);
    }
    tx = updateTransaction(home, tx, { phase: "switched" });
    tx = updateTransaction(home, tx, { phase: "verifying" });
    const record: ManagedPluginRecord = readNativePluginRecord(data, entry, catalog);
    const registry = readManagedPluginRegistry(data, catalog);
    writeManagedPluginRegistry(data, {
      format: 1,
      plugins: [...registry.plugins.filter((plugin) => plugin.id !== record.id), record],
    });
    validateManagedPluginState(data, catalog);
    const enabled = kind === "plugin-install" ? true : options.priorEnabled !== false;
    const after = runPluginList(service.bin, env, data);
    const managedAfter = after.find((row) => row.name === entry.pluginName);
    if (kind === "plugin-update" && options.priorEnabled !== undefined) {
      const loadedOn = managedAfter?.switch?.on !== false;
      if (loadedOn !== options.priorEnabled) {
        runNative(service.bin, ["plugin", options.priorEnabled ? "on" : "off", entry.pluginName, "--dir", data], env, 180_000);
      }
    }
    const finalPlugins = runPluginList(service.bin, env, data);
    assertPluginLoaded(finalPlugins, entry.pluginName, enabled, "after the plugin change");
    if (savedPort && !(await waitForHttp(savedPort, 15_000))) {
      throw new Error("Midi Rill server stopped answering after the plugin change");
    }
    const reinstall = kind === "plugin-update" && prior?.version === entry.version;
    const message =
      kind === "plugin-install"
        ? `Installed Coordinator (${entry.pluginName} ${entry.version}) from ${pluginRequest(entry)}.`
        : reinstall
          ? `Reinstalled Coordinator (${entry.pluginName} ${entry.version}) from ${pluginRequest(entry)}. No newer reviewed Coordinator version is available, so no cross-version migration was performed.`
          : `Updated Coordinator from ${prior?.version ?? "unknown"} to ${entry.version} from ${pluginRequest(entry)}.`;
    changeMidiUpgradeState(home, (state) => ({
      ...state,
      active: {
        ...(state.active ?? { version }),
        previousBackupId: backupId,
      },
      transaction: undefined,
      last: {
        id, kind, status: "completed", fromVersion, toVersion: entry.version,
        backupId, message, completedAt: new Date().toISOString(),
      },
    }));
    return { message, backupDir, plugin: record };
  } catch (error) {
    const failure = error as Error;
    if (switching && backupId && existsSync(midiBackupPath(home, backupId))) {
      const backupDir = midiBackupPath(home, backupId);
      let archiveDir: string | undefined;
      let archiveNote = "";
      await stopMidiServiceForRecovery(home, backupId);
      const archiveId = `${kind}-failed-${Date.now()}`;
      const attemptedArchive = join(home, ".rill/midi-upgrade/archives", archiveId);
      try {
        mkdirSync(join(home, ".rill/midi-upgrade/archives"), { recursive: true, mode: 0o700 });
        createBackupSnapshot({ home, dest: attemptedArchive, id: archiveId, kind: "failed-upgrade", requireHealthy: false });
        archiveDir = attemptedArchive;
      } catch (archiveError) {
        archiveNote = ` The changed state could not be archived (${(archiveError as Error).message}).`;
      }
      try {
        restoreBackup(backupDir, home);
        verifyRoamPatch({ home });
        verifyLiveDatabases(home);
        const version = readRoamVersion(home);
        const port = savedPort ?? 0;
        if (port) await startAndVerifyService({ home, port, expectedVersion: version });
        const message =
          `${failure.message}\nThe previous plugin state was restored from ${backupDir}.` +
          `${archiveDir ? ` Changed state is preserved at ${archiveDir}.` : archiveNote}`;
        setLast(home, {
          id, kind, status: "failed", fromVersion, toVersion: entry.version,
          backupId, ...(archiveDir ? { archive: archiveDir } : {}), message, completedAt: new Date().toISOString(),
          recovery: `Previous plugin state restored automatically${archiveDir ? `; changed state preserved at ${archiveDir}` : ""}`,
        });
        throw new Error(message);
      } catch (restoreError) {
        if ((restoreError as Error).message.startsWith(`${failure.message}\n`)) throw restoreError;
        const message =
          `${failure.message}\nAutomatic plugin rollback failed: ${(restoreError as Error).message}. ` +
          `The backup remains at ${backupDir}. Run "rill midi rollback" to restore the previous plugin state.`;
        changeMidiUpgradeState(home, (state) => ({
          ...state,
          last: {
            id, kind, status: "failed", fromVersion, toVersion: entry.version,
            backupId, message, completedAt: new Date().toISOString(),
            recovery: `Run "rill midi rollback" to restore from ${backupDir}`,
          },
        }));
        throw new Error(message);
      }
    }
    let serviceNote = "";
    if (wasRunning && !switching) {
      try {
        const runtime = inspectMidiService(home);
        if (!runtime.running && savedPort) {
          await startAndVerifyService({ home, port: savedPort, expectedVersion: readRoamVersion(home) });
          serviceNote = ` The service was restored on port ${savedPort}.`;
        }
      } catch (restartError) {
        serviceNote = ` The service did not restart: ${(restartError as Error).message}.`;
      }
    }
    const message = `${failure.message}${serviceNote}`;
    try {
      setLast(home, {
        id, kind,
        status: tx.phase === "staging" || tx.phase === "checked" ? "rejected" : "failed",
        fromVersion, toVersion: entry.version,
        ...(backupId ? { backupId } : {}),
        message, completedAt: new Date().toISOString(),
      });
    } catch {
      // The operation error is reported even when the state file cannot be written.
    }
    throw new Error(message);
  } finally {
  }
}

function latestSupportedPlugin(id: string, catalog: readonly SupportedPlugin[]) {
  const entries = catalog.filter((entry) => entry.id === id);
  if (entries.length === 0) return undefined;
  return [...entries].sort((left, right) => compareVersions(right.version, left.version))[0];
}

export async function installManagedPlugin(options: {
  home: string;
  id: string;
  catalog?: readonly SupportedPlugin[];
}): Promise<{ message: string; backupDir: string; plugin: ManagedPluginRecord }> {
  const catalog = options.catalog ?? SUPPORTED_PLUGINS;
  const entry = latestSupportedPlugin(options.id, catalog);
  if (!entry) throw new Error(`Unsupported Midi Rill plugin: ${options.id}`);
  const data = join(options.home, ".rill/roam");
  const validated = validateManagedPluginState(data, catalog);
  if (validated.registry.plugins.some((plugin) => plugin.id === entry.id)) {
    throw new Error(`Coordinator is already installed; use "rill midi plugin update coordinator" to reinstall or update it`);
  }
  const lock = acquireMidiOperationLock(options.home, "plugin-install");
  try {
    return await runTransaction({ home: options.home, id: lock.id, kind: "plugin-install", entry, catalog });
  } finally {
    lock.release();
  }
}

export async function updateManagedPlugin(options: {
  home: string;
  id: string;
  catalog?: readonly SupportedPlugin[];
  targetVersion?: string;
}): Promise<{ message: string; backupDir: string; plugin: ManagedPluginRecord }> {
  const catalog = options.catalog ?? SUPPORTED_PLUGINS;
  const latest = latestSupportedPlugin(options.id, catalog);
  if (!latest) throw new Error(`Unsupported Midi Rill plugin: ${options.id}`);
  const data = join(options.home, ".rill/roam");
  const validated = validateManagedPluginState(data, catalog);
  const installed = validated.registry.plugins.find((plugin) => plugin.id === latest.id);
  if (!installed) throw new Error(`Coordinator is not installed; run "rill midi plugin install coordinator" first`);
  const target = options.targetVersion
    ? catalog.find((candidate) => candidate.id === latest.id && candidate.version === options.targetVersion)
    : latest;
  if (!target) throw new Error(`Unsupported Coordinator version: ${options.targetVersion}`);
  const priorEnabled = (() => {
    const plugins = (() => {
      try {
        const service = inspectMidiService(options.home);
        if (!service.running) return undefined;
        return runPluginList(service.bin, service.env, data);
      } catch {
        return undefined;
      }
    })();
    if (!plugins) return true;
    const row = plugins.find((plugin) => plugin.name === target.pluginName);
    return row?.switch?.on !== false;
  })();
  const lock = acquireMidiOperationLock(options.home, "plugin-update");
  try {
    return await runTransaction({
      home: options.home,
      id: lock.id,
      kind: "plugin-update",
      entry: target,
      prior: installed,
      priorEnabled,
      catalog,
    });
  } finally {
    lock.release();
  }
}

export async function switchManagedPlugin(options: {
  home: string;
  id: string;
  on: boolean;
  catalog?: readonly SupportedPlugin[];
}): Promise<{ message: string }> {
  const catalog = options.catalog ?? SUPPORTED_PLUGINS;
  const entry = findSupportedPlugin(options.id, catalog);
  if (!entry) throw new Error(`Unsupported Midi Rill plugin: ${options.id}`);
  const data = join(options.home, ".rill/roam");
  const validated = validateManagedPluginState(data, catalog);
  if (!validated.registry.plugins.some((plugin) => plugin.id === entry.id)) {
    throw new Error(`Coordinator is not installed; run "rill midi plugin install coordinator" first`);
  }
  const service = inspectMidiService(options.home);
  if (!service.running) throw new Error("Midi Rill server is not running; start it with rill midi start");
  const output = runNative(service.bin, ["plugin", options.on ? "on" : "off", entry.pluginName, "--dir", data], service.env, 180_000);
  const plugins = runPluginList(service.bin, service.env, data);
  assertPluginLoaded(plugins, entry.pluginName, options.on, "after the plugin switch");
  return { message: output || `${entry.pluginName} ${options.on ? "on" : "off"}` };
}

export function managedPluginBackupInfo(home: string) {
  const state = readUpgradeState(home);
  return state?.last;
}
