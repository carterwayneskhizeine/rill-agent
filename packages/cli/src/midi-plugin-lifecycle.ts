import { spawnSync } from "node:child_process";
import { deployMidi } from "./midi-plugin.ts";
import {
  acquireMidiOperationLock,
  inspectMidiService,
  restartMidiService,
} from "./midi-upgrade.ts";

type NativeResult = { status: number; output: string };

const MUTATING = new Set(["install", "update", "remove", "on", "off", "retry"]);

function writeOutput(result: { stdout?: string; stderr?: string }) {
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
}

function restartHint(output: string) {
  return /(?:^|\n)\s*restart needed:|needs a restart of Pi|dependencies changed:.*restart/i.test(output);
}

function needsRestartAfterChange(bin: string, env: NodeJS.ProcessEnv, data: string, output: string) {
  if (restartHint(output)) return true;
  const listed = spawnSync(bin, ["plugin", "list", "--dir", data, "--json"], {
    env,
    encoding: "utf8",
    timeout: 60_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (listed.status !== 0) return false;
  try {
    const plugins = (JSON.parse(listed.stdout) as { plugins?: { state?: string; switch?: { on?: boolean } }[] }).plugins ?? [];
    return plugins.some((entry) =>
      entry.state === "on_pending" || entry.state === "off_pending" || entry.state === "changed" ||
      (entry.switch?.on === true && entry.state === "refused_running"));
  } catch {
    return false;
  }
}

async function restartWhenNeeded(home: string, bin: string, env: NodeJS.ProcessEnv, data: string, output: string) {
  if (!needsRestartAfterChange(bin, env, data, output)) return;
  const service = inspectMidiService(home);
  if (!service.running) return;
  if (service.serviceUnit) {
    await restartMidiService(home, service.serviceUnit, service.port);
  } else {
    const restarted = spawnSync(bin, ["restart", "--dir", data, "--host", "127.0.0.1", ...(service.port ? ["--port", String(service.port)] : [])], {
      env,
      encoding: "utf8",
      timeout: 120_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    writeOutput(restarted);
    if (restarted.status !== 0) throw new Error(`Midi Rill restart failed (exit ${restarted.status})`);
  }
}

function runNativePlugin(
  bin: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  data: string,
  options: { cwd: string; interactive: boolean },
): NativeResult {
  if (options.interactive) {
    const result = spawnSync(bin, ["plugin", ...args, "--dir", data], {
      cwd: options.cwd,
      env,
      stdio: "inherit",
      timeout: 600_000,
    });
    if (result.error) throw new Error(`Pi Roam plugin ${args[0] ?? ""} did not run: ${result.error.message}`);
    return { status: result.status ?? 1, output: "" };
  }
  const result = spawnSync(bin, ["plugin", ...args, "--dir", data], {
    cwd: options.cwd,
    env,
    encoding: "utf8",
    timeout: 600_000,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error) throw new Error(`Pi Roam plugin ${args[0] ?? ""} did not run: ${result.error.message}`);
  writeOutput(result);
  return { status: result.status ?? 1, output: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

/** Forwards one native Roam plugin command with the Rill profile and environment. */
export async function runNativePluginCommand(options: {
  home: string;
  bin: string;
  env: NodeJS.ProcessEnv;
  data: string;
  args: string[];
  cwd?: string;
}) {
  const action = options.args[0] ?? "";
  const cwd = options.cwd ?? process.cwd();
  const interactive = action === "install" && !options.args.includes("--yes") && Boolean(process.stdin.isTTY);
  const run = async () => {
    const result = runNativePlugin(options.bin, options.args, options.env, options.data, { cwd, interactive });
    if (result.status === 0 && MUTATING.has(action)) {
      await restartWhenNeeded(options.home, options.bin, options.env, options.data, result.output);
    }
    return result.status;
  };
  if (!MUTATING.has(action)) return run();
  const lock = acquireMidiOperationLock(options.home, `plugin-${action}`);
  try {
    return await run();
  } finally {
    lock.release();
  }
}

/** Deploys the bundled rill.midi source and asks Roam's native Apply to load it. */
export async function deployMidiPlugin(options: {
  home: string;
  bin: string;
  env: NodeJS.ProcessEnv;
  data: string;
}) {
  const lock = acquireMidiOperationLock(options.home, "plugin-rill");
  try {
    deployMidi(options.data);
    const result = spawnSync(options.bin, ["apply", "--dir", options.data], {
      env: options.env,
      encoding: "utf8",
      timeout: 300_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    if (result.error) throw new Error(`Pi Roam apply did not run: ${result.error.message}`);
    writeOutput(result);
    const status = result.status ?? 1;
    if (status === 0) {
      await restartWhenNeeded(options.home, options.bin, options.env, options.data, `${result.stdout ?? ""}${result.stderr ?? ""}`);
    }
    return status;
  } finally {
    lock.release();
  }
}

/** Forwards native Roam Apply, which loads changed local plugin folders and accepted dependency installs. */
export async function runNativeApplyCommand(options: {
  home: string;
  bin: string;
  env: NodeJS.ProcessEnv;
  data: string;
  cwd?: string;
}) {
  const lock = acquireMidiOperationLock(options.home, "plugin-apply");
  try {
    const result = spawnSync(options.bin, ["apply", "--dir", options.data], {
      cwd: options.cwd,
      env: options.env,
      encoding: "utf8",
      timeout: 300_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    if (result.error) throw new Error(`Pi Roam apply did not run: ${result.error.message}`);
    writeOutput(result);
    const status = result.status ?? 1;
    if (status === 0) {
      await restartWhenNeeded(options.home, options.bin, options.env, options.data, `${result.stdout ?? ""}${result.stderr ?? ""}`);
    }
    return status;
  } finally {
    lock.release();
  }
}
