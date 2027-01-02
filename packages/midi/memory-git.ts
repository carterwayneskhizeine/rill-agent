import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
// Local Git history and private-remote push for the MemFS v2 memory tree.
// Git identity always comes from the owner's global Git configuration; no separate identity is configured here.

import { execFile, spawn, spawnSync } from "node:child_process";
import { realpathSync, chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import { normalizeMemoryPath } from "./memory-format.ts";

export type GitIdentity = { name: string; email: string };
export type GitCommitSummary = {
  sha: string;
  parents: string[];
  at: number;
  authorName: string;
  authorEmail: string;
  subject: string;
  body: string;
  files: { path: string; status: string }[];
};
export type GitCommitDetail = Omit<GitCommitSummary, "files"> & {
  files: { path: string; status: string; before: string | null; after: string | null }[];
};
export type PushStatus = {
  state: "idle" | "unconfigured" | "pending" | "pushing" | "ok" | "error";
  attempts: number;
  lastError?: string;
  updatedAt: number;
  head?: string;
  nextAt?: number;
};

const EXCLUDE = [
  "memory.sqlite",
  "memory.sqlite-*",
  "memory.sqlite-*/*",
  ".memory-operation.lock",
  ".memory-operation.lock/*",
  "*.tmp",
  ".rill-memory-*",
  "memory.state.json",
  "/*.md",
  "!/human.md",
  "!/persona.md",
  "!/MEMORY.md",
];

function isMemoryTreePath(path: string) {
  return normalizeMemoryPath(path) === path;
}

function realOwnerHome() {
  try { return userInfo().homedir; } catch { return process.env.HOME ?? "/root"; }
}

function gitEnvironment(useOwnerHome: boolean): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_INDEX_FILE;
  delete env.GIT_OBJECT_DIRECTORY;
  if (useOwnerHome) {
    const home = realOwnerHome();
    env.HOME = home;
    env.XDG_CONFIG_HOME = join(home, ".config");
  }
  return env;
}

let cachedIdentity: GitIdentity | undefined;
export function ownerGitIdentity(): GitIdentity {
  if (cachedIdentity) return cachedIdentity;
  const env = gitEnvironment(true);
  const read = (key: string) => {
    const result = spawnSync("git", ["config", "--global", "--get", key], { env, encoding: "utf8", timeout: 10_000 });
    return result.status === 0 ? result.stdout.trim() : "";
  };
  const name = read("user.name");
  const email = read("user.email");
  if (!name || !email) throw Error("The owner's global Git identity (user.name and user.email) is not configured.");
  cachedIdentity = { name, email };
  return cachedIdentity;
}

export function redactGitError(text: string) {
  return text
    .replace(/(?:gh[pousr]_[A-Za-z0-9_]+|sk-[A-Za-z0-9_-]{8,})/gu, "[redacted]")
    .replace(/(https?:\/\/)[^/@\s]+@/gu, "$1[redacted]@")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, 400);
}

function run(root: string, args: string[], options: { timeout?: number; allowFail?: boolean } = {}) {
  const result = spawnSync("git", ["-C", root, ...args], {
    env: gitEnvironment(false),
    encoding: "utf8",
    timeout: options.timeout ?? 30_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) throw Error(`git ${args[0] ?? ""} failed: ${redactGitError(result.error.message)}`);
  if (result.status !== 0 && !options.allowFail) {
    throw Error(`git ${args[0] ?? ""} failed: ${redactGitError((result.stderr || result.stdout || "").trim())}`);
  }
  return { status: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

export function isGitRepo(root: string) {
  const gitDir = join(root, ".git");
  const stat = lstatSync(gitDir, { throwIfNoEntry: false });
  if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) return false;
  return existsSync(join(gitDir, "HEAD"));
}

export function ensureMemoryRepo(root: string) {
  if (!isGitRepo(root)) {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    run(root, ["init", "-b", "main"], { timeout: 30_000 });
    try { chmodSync(join(root, ".git"), 0o700); } catch {}
  }
  try { run(root, ["config", "core.quotepath", "false"]); } catch {}
  const exclude = join(root, ".git", "info", "exclude");
  mkdirSync(join(root, ".git", "info"), { recursive: true, mode: 0o700 });
  const current = String(existsSync(exclude) ? readFileSync(exclude, "utf8") : "");
  const lines = new Set<string>(current.split("\n").map((line: string) => line.trim()).filter(Boolean));
  let changed = false;
  for (const pattern of EXCLUDE) if (!lines.has(pattern)) { lines.add(pattern); changed = true; }
  if (changed) {
    writeFileSync(exclude, [...lines].join("\n") + "\n", { mode: 0o600 });
    try { chmodSync(exclude, 0o600); } catch {}
  }
}

export function gitHead(root: string): string | undefined {
  if (!isGitRepo(root)) return undefined;
  const result = run(root, ["rev-parse", "--verify", "--quiet", "HEAD"], { allowFail: true });
  return result.status === 0 ? result.stdout.trim() || undefined : undefined;
}

export function commitMemoryTree(root: string, message: string): { committed: boolean; sha?: string } {
  ensureMemoryRepo(root);
  const identity = ownerGitIdentity();
  run(root, ["add", "-A", "--", "."]);
  const listed = (run(root, ["ls-files", "-z"]).stdout as string).split("\0").filter((path: string) => Boolean(path));
  const unwanted = listed.filter((path: string) => !isMemoryTreePath(path));
  if (unwanted.length > 0) run(root, ["rm", "--cached", "--ignore-unmatch", "--", ...unwanted]);
  const unsafe = listed.filter((path: string) => {
    const full = join(root, path);
    try {
      const stat = lstatSync(full, { throwIfNoEntry: false });
      return !stat || stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1;
    } catch { return true; }
  });
  if (unsafe.length > 0) run(root, ["rm", "--cached", "--ignore-unmatch", "--", ...unsafe]);
  const staged = run(root, ["diff", "--cached", "--quiet"], { allowFail: true });
  if (staged.status === 0) return { committed: false };
  run(root, [
    "-c", `user.name=${identity.name}`,
    "-c", `user.email=${identity.email}`,
    "-c", "commit.gpgsign=false",
    "commit", "-m", message,
  ]);
  return { committed: true, sha: run(root, ["rev-parse", "HEAD"]).stdout.trim() };
}

export function getRemoteUrl(root: string): string | undefined {
  if (!isGitRepo(root)) return undefined;
  const result = run(root, ["remote", "get-url", "origin"], { allowFail: true });
  const url = result.status === 0 ? result.stdout.trim() : "";
  return url || undefined;
}

export function isSafeRemoteUrl(url: string) {
  const value = url.trim();
  if (!value || /[\r\n\0]/u.test(value)) return false;
  if (/(gh[pousr]_[A-Za-z0-9_]+|sk-[A-Za-z0-9_-]{8,})/u.test(value)) return false;
  if (/^https?:\/\//iu.test(value)) return !/^https?:\/\/[^/@\s]+@/iu.test(value);
  if (/^ssh:\/\//iu.test(value)) return true;
  if (/^file:\/\//iu.test(value)) return !/^file:\/\/[^/@\s]+@/iu.test(value);
  if (/^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+:/u.test(value)) return true;
  return false;
}

// Only an owner action can authorize a destination. A portable backup is untrusted input.
export function approvedRemote(root: string, url: string) {
  const result = run(root, ["config", "--local", "--get-all", "rill.memoryRemote"], { allowFail: true });
  return isSafeRemoteUrl(url) && result.status === 0 && result.stdout.split("\n").includes(url);
}

async function privateDestination(url: string) {
  try {
    if (url.startsWith("file:///")) {
      const path = fileURLToPath(url);
      const parent = lstatSync(dirname(path));
      return realpathSync(path) === path && parent.uid === process.getuid?.() && (parent.mode & 0o077) === 0 &&
        lstatSync(path).uid === parent.uid && run(path, ["rev-parse", "--is-bare-repository"]).stdout.trim() === "true";
    }
    const repo = /^https:\/\/github\.com\/([a-z0-9-]+\/[a-z0-9_.-]+?)\.git$/iu.exec(url)?.[1];
    if (!repo) return false;
    const { stdout } = await promisify(execFile)("gh", ["repo", "view", "github.com/" + repo,
      "--json", "nameWithOwner,isPrivate,viewerPermission"], { env: gitEnvironment(true), timeout: 10000 });
    const info = JSON.parse(stdout);
    return info.nameWithOwner === repo && info.isPrivate === true && info.viewerPermission === "ADMIN";
  } catch { return false; }
}

export async function authorizeRemote(root: string, url: string) {
  if (!isSafeRemoteUrl(url) || !await privateDestination(url)) throw Error("Cannot verify a private memory destination under your control.");
  if (!approvedRemote(root, url)) run(root, ["config", "--local", "--add", "rill.memoryRemote", url]);
}

export async function canPush(root: string, url: string) {
  if (!approvedRemote(root, url) || !await privateDestination(url)) return false;
  // Git may rewrite URLs or use a separate push destination. Resolve it in the push environment.
  const resolved = spawnSync("git", ["-C", root, "remote", "get-url", "--push", "--all", "origin"],
    { env: gitEnvironment(true), encoding: "utf8", timeout: 5000 });
  return resolved.status === 0 && resolved.stdout.trim() === url && getRemoteUrl(root) === url;
}

export function setRemoteUrl(root: string, url: string) {
  if (!isSafeRemoteUrl(url)) throw Error("The memory repository URL must not contain credentials.");
  ensureMemoryRepo(root);
  const existing = getRemoteUrl(root);
  if (existing) run(root, ["remote", "set-url", "origin", url.trim()]);
  else run(root, ["remote", "add", "origin", url.trim()]);
  markPushPending(root);
}

const COMMIT_FORMAT = "%H%x00%P%x00%an%x00%ae%x00%aI%x00%s%x00%b%x1e";

function parseCommits(stdout: string): Omit<GitCommitSummary, "files">[] {
  const commits: Omit<GitCommitSummary, "files">[] = [];
  for (const record of stdout.split("\x1e")) {
    if (!record.trim()) continue;
    const fields = record.replace(/^\n+/u, "").split("\0");
    const [sha = "", parents = "", authorName = "", authorEmail = "", atText = "", subject = "", body = ""] = fields;
    if (!sha) continue;
    const at = new Date(atText).getTime();
    commits.push({
      sha, parents: parents.split(/\s+/u).filter(Boolean), at: Number.isFinite(at) ? at : 0,
      authorName, authorEmail, subject, body: body.trim(),
    });
  }
  return commits;
}

function changedFiles(root: string, sha: string): { path: string; status: string }[] {
  const result = run(root, ["diff-tree", "--no-commit-id", "--name-status", "-r", "--root", "-z", sha], { allowFail: true });
  if (result.status !== 0) return [];
  const tokens = result.stdout.split("\0").filter(Boolean);
  const files: { path: string; status: string }[] = [];
  for (let index = 0; index + 1 < tokens.length; index += 2) {
    const status = tokens[index]!.slice(0, 1) || "M";
    files.push({ path: tokens[index + 1]!.replace(/\\/g, "/"), status });
  }
  return files;
}

export function gitLog(root: string, options: { limit?: number } = {}): GitCommitSummary[] {
  if (!isGitRepo(root) || !gitHead(root)) return [];
  const limit = Math.max(1, Math.min(options.limit ?? 50, 200));
  const result = run(root, ["log", `--max-count=${limit}`, `--format=${COMMIT_FORMAT}`, "--date=iso-strict"], { allowFail: true });
  if (result.status !== 0) return [];
  return parseCommits(result.stdout).map(commit => ({ ...commit, files: changedFiles(root, commit.sha) }));
}

/** Commit list without per-commit diff-tree work, for the activity calendar and overview timeline. */
export function gitLogSummary(root: string, options: { limit?: number } = {}): GitCommitSummary[] {
  if (!isGitRepo(root) || !gitHead(root)) return [];
  const limit = Math.max(1, Math.min(options.limit ?? 50, 500));
  const result = run(root, ["log", `--max-count=${limit}`, `--format=${COMMIT_FORMAT}`, "--date=iso-strict"], { allowFail: true });
  if (result.status !== 0) return [];
  return parseCommits(result.stdout).map(commit => ({ ...commit, files: [] }));
}

export function gitLogForPath(root: string, path: string, limit = 50): GitCommitSummary[] {
  if (!isGitRepo(root) || !gitHead(root)) return [];
  const result = run(root, ["log", `--max-count=${limit}`, `--format=${COMMIT_FORMAT}`, "--date=iso-strict", "--", path], { allowFail: true });
  if (result.status !== 0) return [];
  return parseCommits(result.stdout).map(commit => ({ ...commit, files: changedFiles(root, commit.sha).filter(file => file.path === path) }));
}

function readBlob(root: string, ref: string, path: string): string | null {
  const result = run(root, ["show", `${ref}:${path}`], { allowFail: true });
  return result.status === 0 ? result.stdout : null;
}

export function gitCommitDetail(root: string, sha: string): GitCommitDetail | undefined {
  if (!isGitRepo(root) || !/^[0-9a-f]{4,64}$/iu.test(sha)) return undefined;
  const result = run(root, ["show", "-s", `--format=${COMMIT_FORMAT}`, "--date=iso-strict", sha], { allowFail: true });
  if (result.status !== 0) return undefined;
  const [summary] = parseCommits(result.stdout);
  if (!summary) return undefined;
  const parent = summary.parents[0];
  const files = changedFiles(root, summary.sha).map(file => ({
    path: file.path,
    status: file.status,
    before: parent ? readBlob(root, parent, file.path) : null,
    after: readBlob(root, summary.sha, file.path),
  }));
  return { ...summary, files };
}

export function gitContentAt(root: string, ref: string, path: string): string | undefined {
  if (!isGitRepo(root)) return undefined;
  const value = readBlob(root, ref, path);
  return value === null ? undefined : value;
}

// ---- background push ----

type PushState = { running: boolean; dirty: boolean; timer?: ReturnType<typeof setTimeout> };
const pushStates = new Map<string, PushState>();

function statusFile(root: string) {
  return join(root, ".git", "rill-memory-push.json");
}

export function readPushStatus(root: string): PushStatus {
  try {
    const raw = readFileSync(statusFile(root), "utf8");
    const parsed = JSON.parse(raw) as PushStatus;
    if (parsed && typeof parsed.state === "string") return parsed;
  } catch {}
  const remote = getRemoteUrl(root);
  return { state: remote ? "idle" : "unconfigured", attempts: 0, updatedAt: 0 };
}

function writePushStatus(root: string, status: PushStatus) {
  try {
    const file = statusFile(root);
    mkdirSync(join(root, ".git"), { recursive: true, mode: 0o700 });
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(status), { mode: 0o600 });
    chmodSync(temp, 0o600);
    renameSync(temp, file);
  } catch {}
}

function pushDelays() {
  const base = Number(process.env.RILL_MEMORY_PUSH_RETRY_MS);
  const retryMs = Number.isFinite(base) && base >= 0 ? Math.max(0, Math.floor(base)) : 1000;
  const maxAttemptsRaw = Number(process.env.RILL_MEMORY_PUSH_ATTEMPTS);
  const maxAttempts = Number.isFinite(maxAttemptsRaw) && maxAttemptsRaw > 0 ? Math.min(10, Math.floor(maxAttemptsRaw)) : 4;
  return { retryMs, maxAttempts };
}

function runPushOnce(root: string, remote: string): Promise<{ ok: boolean; error?: string }> {
  return new Promise(resolve => {
    const identity = ownerGitIdentity();
    const child = spawn("git", [
      "-C", root,
      "-c", `user.name=${identity.name}`,
      "-c", `user.email=${identity.email}`,
      "-c", "commit.gpgsign=false",
      "-c", "http.followRedirects=false", "push", remote, "refs/heads/main:refs/heads/main",
    ], {
      env: gitEnvironment(true),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    let stdout = "";
    let settled = false;
    const finish = (result: { ok: boolean; error?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      try { child.kill("SIGTERM"); } catch {}
      finish({ ok: false, error: "push timed out" });
    }, 45_000);
    child.stdout.on("data", (chunk: unknown) => { stdout += String(chunk).slice(0, 4096); });
    child.stderr.on("data", (chunk: unknown) => { stderr += String(chunk).slice(0, 4096); });
    child.on("error", (error: Error) => finish({ ok: false, error: redactGitError(error.message) }));
    child.on("close", (code: number | null) => {
      if (code === 0) finish({ ok: true });
      else finish({ ok: false, error: redactGitError(stderr || stdout || `exit ${code}`) });
    });
  });
}

async function pushLoop(root: string, state: PushState) {
  const { retryMs, maxAttempts } = pushDelays();
  let attempts = 0;
  try {
    while (true) {
      const remote = getRemoteUrl(root);
      if (!remote) {
        writePushStatus(root, { state: "unconfigured", attempts, updatedAt: Date.now(), head: gitHead(root) });
        return;
      }
      state.dirty = false;
      attempts += 1;
      writePushStatus(root, { state: "pushing", attempts, updatedAt: Date.now(), head: gitHead(root) });
      const result = await canPush(root, remote) ? await runPushOnce(root, remote)
        : { ok: false, error: "Memory push paused. The private destination could not be verified." };
      if (result.ok) {
        writePushStatus(root, { state: "ok", attempts, updatedAt: Date.now(), head: gitHead(root) });
        if (state.dirty) continue;
        return;
      }
      if (attempts >= maxAttempts) {
        writePushStatus(root, { state: "error", attempts, lastError: result.error, updatedAt: Date.now(), head: gitHead(root) });
        return;
      }
      const delay = Math.min(30_000, retryMs * 2 ** (attempts - 1));
      writePushStatus(root, {
        state: "pending", attempts, lastError: result.error, updatedAt: Date.now(), head: gitHead(root),
        nextAt: Date.now() + delay,
      });
      await new Promise<void>(resolve => {
        state.timer = setTimeout(resolve, delay);
        (state.timer as unknown as { unref?: () => void }).unref?.();
      });
      if (getRemoteUrl(root) !== remote) continue;
    }
  } finally {
    state.running = false;
    if (state.dirty) {
      state.dirty = false;
      schedulePush(root);
    }
  }
}

/** Schedules a background push; never throws into the foreground write path. */
export function schedulePush(root: string) {
  if (!isGitRepo(root)) return;
  if (!getRemoteUrl(root)) {
    const current = readPushStatus(root);
    if (current.state !== "unconfigured") writePushStatus(root, { state: "unconfigured", attempts: 0, updatedAt: Date.now(), head: gitHead(root) });
    return;
  }
  const status = readPushStatus(root);
  if (status.state === "ok" && status.head === gitHead(root)) return;
  let state = pushStates.get(root);
  if (!state) {
    state = { running: false, dirty: false };
    pushStates.set(root, state);
  }
  if (state.running) {
    state.dirty = true;
    return;
  }
  state.running = true;
  void pushLoop(root, state).catch(error => {
    state!.running = false;
    writePushStatus(root, { state: "error", attempts: 1, lastError: redactGitError(String(error)), updatedAt: Date.now(), head: gitHead(root) });
  });
}

export function markPushPending(root: string) {
  if (!isGitRepo(root) || !getRemoteUrl(root)) return;
  try {
    writePushStatus(root, { state: "pending", attempts: 0, updatedAt: Date.now(), head: gitHead(root) });
  } catch {}
}
