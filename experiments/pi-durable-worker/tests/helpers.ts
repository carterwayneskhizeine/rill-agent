// Shared fixture for the experiment tests: one temporary home, a synthetic
// workspace, the scripted provider preload and small process helpers.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { TestContext } from "node:test";

export const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
export const launcher = fileURLToPath(new URL("../../../rill", import.meta.url));
export const preloadUrl = new URL("./preload.ts", import.meta.url).href;
export const routeACli = fileURLToPath(new URL("../route-a/background.ts", import.meta.url));
export const routeBClient = fileURLToPath(new URL("../route-b/client.ts", import.meta.url));
export const routeBScheduler = fileURLToPath(new URL("../route-b/scheduler.ts", import.meta.url));

export interface Scenario {
  batches?: { name: string; args: Record<string, unknown> }[][];
  final?: string;
  hold?: number[];
  holdRelease?: string;
  holdMarker?: string;
}

export interface Home {
  home: string;
  workspace: string;
  taskDir: string;
  requests: string;
  env: Record<string, string>;
}

export function makeHome(t: TestContext, scenario: Scenario = {}, extra: Record<string, string> = {}): Home {
  const home = mkdtempSync(join(tmpdir(), "rill-pid-exp-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  symlinkSync(process.execPath, join(home, "node"));
  const workspace = join(home, "work");
  mkdirSync(workspace);
  const taskDir = join(home, ".rill", "tasks");
  const requests = join(home, "requests.jsonl");
  const scenarioFile = join(home, "scenario.json");
  writeFileSync(scenarioFile, JSON.stringify(scenario));
  const env: Record<string, string> = {
    PATH: home + ":/usr/bin:/bin", HOME: home,
    NODE_OPTIONS: "--import=" + preloadUrl,
    RILL_MODEL: "deepseek/deepseek-flash",
    DEEPSEEK_API_KEY: "first-key",
    EXPERIMENT_SCENARIO_FILE: scenarioFile,
    EXPERIMENT_PROVIDER_LOG: requests,
    EXPERIMENT_WORKER_CONFIG: join(home, "worker-config.json"),
    ...extra,
  };
  return { home, workspace, taskDir, requests, env };
}

export function writeScenario(h: Home, name: string, scenario: Scenario): string {
  const path = join(h.home, name + ".json");
  writeFileSync(path, JSON.stringify(scenario));
  h.env.EXPERIMENT_SCENARIO_FILE = path;
  return path;
}

export function envFor(h: Home, scenarioFile: string, log: string, extra: Record<string, string> = {}) {
  return { ...h.env, EXPERIMENT_SCENARIO_FILE: scenarioFile, EXPERIMENT_PROVIDER_LOG: log, ...extra };
}

export function writeWorkerConfig(h: Home, config: Record<string, string>): string {
  const path = h.env.EXPERIMENT_WORKER_CONFIG;
  writeFileSync(path, JSON.stringify(config));
  return path;
}

export function clearWorkerConfig(h: Home) {
  const path = h.env.EXPERIMENT_WORKER_CONFIG;
  if (existsSync(path)) rmSync(path);
}

function lastJson(stdout: string, stderr: string) {
  const lines = (stdout + "\n" + stderr).trim().split("\n").reverse();
  for (const line of lines) {
    try {
      const value = JSON.parse(line);
      if (value !== null && typeof value === "object") return value;
    } catch { /* keep looking */ }
  }
  return undefined;
}

export function runRillTask(h: Home, args: string[], env: Record<string, string> = {}, timeout = 40_000) {
  const child = spawnSync(launcher, ["task", ...args], {
    cwd: h.home, timeout, encoding: "utf8", env: { ...h.env, ...env },
  });
  return { code: child.status, stdout: child.stdout, stderr: child.stderr, json: lastJson(child.stdout, child.stderr) };
}

export function runRouteA(h: Home, args: string[], env: Record<string, string> = {}, timeout = 40_000) {
  const child = spawnSync(process.execPath, [routeACli, ...args], {
    cwd: h.home, timeout, encoding: "utf8", env: { ...h.env, ...env },
  });
  return { code: child.status, stdout: child.stdout, stderr: child.stderr, json: lastJson(child.stdout, child.stderr) };
}

export function runRouteB(h: Home, args: string[], env: Record<string, string> = {}, timeout = 40_000) {
  const child = spawnSync(process.execPath, [routeBClient, ...args], {
    cwd: h.home, timeout, encoding: "utf8", env: { ...h.env, ...env },
  });
  return { code: child.status, stdout: child.stdout, stderr: child.stderr, json: lastJson(child.stdout, child.stderr) };
}

export function startRouteB(h: Home, args: string[], env: Record<string, string> = {}) {
  const child = spawn(process.execPath, [routeBClient, ...args], {
    cwd: h.home, env: { ...h.env, ...env }, stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout!.on("data", data => { stdout += data.toString(); });
  child.stderr!.on("data", data => { stderr += data.toString(); });
  const done = new Promise<{ code: number | null; stdout: string; stderr: string }>(resolve => {
    child.on("close", code => resolve({ code, stdout, stderr }));
  });
  return { child, done };
}

export function startRouteA(h: Home, args: string[], env: Record<string, string> = {}) {
  const child = spawn(process.execPath, [routeACli, ...args], {
    cwd: h.home, env: { ...h.env, ...env }, stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout!.on("data", data => { stdout += data.toString(); });
  child.stderr!.on("data", data => { stderr += data.toString(); });
  const done = new Promise<{ code: number | null; stdout: string; stderr: string }>(resolve => {
    child.on("close", code => resolve({ code, stdout, stderr }));
  });
  return { child, done };
}

export function runModel(h: Home, args: string[], env: Record<string, string> = {}, timeout = 20_000) {
  const child = spawnSync(launcher, ["model", ...args], {
    cwd: h.home, timeout, encoding: "utf8", env: { ...h.env, ...env },
  });
  return { code: child.status, stdout: child.stdout, stderr: child.stderr, json: lastJson(child.stdout, child.stderr) };
}

export function requestsOf(file: string): any[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
}

export function createTask(h: Home, goal: string, extra: string[] = [], env: Record<string, string> = {}) {
  return runRillTask(h, ["create", "--workspace", "work", ...extra, goal], env);
}

export function waitUntil(check: () => boolean, timeoutMs = 20_000, message = "condition") {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for " + message);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
}

export async function waitUntilAsync(check: () => boolean, timeoutMs = 20_000, message = "condition") {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for " + message);
    await new Promise<void>(resolve => setTimeout(resolve, 50));
  }
}

export function sleep(ms: number) {
  return new Promise<void>(resolve => setTimeout(resolve, ms));
}

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function sessionFile(home: string, id: string): string | undefined {
  const dir = join(home, ".rill", "sessions");
  if (!existsSync(dir)) return undefined;
  const name = readdirSync(dir).find(entry => entry.endsWith("_" + id + ".jsonl"));
  return name === undefined ? undefined : join(dir, name);
}

export function readSessionText(home: string, id: string): string {
  const file = sessionFile(home, id);
  if (file === undefined) throw new Error("No session file for " + id);
  return readFileSync(file, "utf8");
}

export function digest(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}
