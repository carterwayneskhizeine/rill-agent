import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { storedConversations, storedEntries, storedProviderSession, storedTurns } from "./runtime-records.ts";

export const launcher = fileURLToPath(new URL("../../../rill", import.meta.url));
export const deepseek = "deepseek/deepseek-flash";
export const opencode = "opencode-go/deepseek-v4.1-flash";
export const hasTmux = spawnSync("tmux", ["-V"]).status === 0;
export const sessionIdSource = "[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|[1-9][0-9]*";

function localRecords(home: string, env: NodeJS.ProcessEnv, id: string): any[] {
  const dir = env.RILL_SESSION_DIR ?? join(home, ".rill", "sessions");
  if (!existsSync(dir)) return [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".jsonl")) continue;
    let lines: string[];
    try { lines = readFileSync(join(dir, name), "utf8").split("\n").filter(Boolean); }
    catch { continue; }
    if (!lines.length) continue;
    let header: { type?: string; id?: string };
    try { header = JSON.parse(lines[0]); } catch { continue; }
    if (header.type !== "session" || header.id !== id) continue;
    return lines.slice(1).flatMap(line => {
      try { return [JSON.parse(line)]; } catch { return []; }
    });
  }
  return [];
}

function localConversations(home: string, env: NodeJS.ProcessEnv): string[] {
  const dir = env.RILL_SESSION_DIR ?? join(home, ".rill", "sessions");
  if (!existsSync(dir)) return [];
  const ids: string[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".jsonl")) continue;
    let first = "";
    try { first = readFileSync(join(dir, name), "utf8").split("\n", 1)[0]; }
    catch { continue; }
    try {
      const header = JSON.parse(first);
      if (header?.type === "session" && typeof header.id === "string") ids.push(header.id);
    } catch { /* old or damaged JSONL stays untouched */ }
  }
  return ids;
}

function localTurns(home: string, env: NodeJS.ProcessEnv, id: string) {
  return localRecords(home, env, id)
    .filter(entry => entry.type === "custom" && entry.customType === "rill.turn")
    .map(entry => entry.data ?? {});
}

export function startDaemon(env: NodeJS.ProcessEnv) {
  const result = spawnSync(launcher, ["app-server", "daemon", "start"], { env, encoding: "utf8", timeout: 20000 });
  assert.equal(result.status, 0, result.stderr || result.stdout || result.error?.message);
  return result;
}

const shell = `before=$(stty -g)
"$@"
code=$?
after=$(stty -g)
if [[ "$before" == "$after" ]]; then
  printf '\\nTerminal restored, exit %s\\n' "$code"
else
  printf '\\nTerminal modes changed, exit %s\\n' "$code"
fi
read -r keep_open`;

export function terminal(t: TestContext, extraEnv: NodeJS.ProcessEnv = {}) {
  const home = mkdtempSync(join(tmpdir(), "rill-chat-"));
  const workspace = join(home, "knowledge");
  const otherCwd = join(home, "elsewhere");
  const dir = join(home, ".rill");
  const config = join(home, "tmux.conf");
  const socket = join(home, "tmux");
  for (const path of [workspace, otherCwd]) mkdirSync(path);
  symlinkSync(process.execPath, join(home, "node"));
  writeFileSync(config, "set -g status off\nset -g default-shell /bin/bash\n");
  const env = { HOME: home, PATH: home + ":/usr/bin:/bin", LANG: "C.UTF-8", ...extraEnv };
  function tmux(args: string[], input?: string) {
    return spawnSync("tmux", ["-S", socket, "-f", config, ...args], { env, input, timeout: 5000, encoding: "utf8" });
  }
  function run(...args: string[]) {
    const result = tmux(args);
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    return result.stdout;
  }
  t.after(() => {
    tmux(["kill-server"]);
    spawnSync(launcher, ["app-server", "daemon", "stop", "--force"], { env, timeout: 5000 });
    rmSync(home, { recursive: true, force: true });
  });
  function start(name: string, args: string[], cwd = otherCwd, prefix: string[] = [], command?: string[]) {
    run("new-session", "-dE", "-s", name, "-x", "105", "-y", "30", "-c", cwd,
      "/bin/bash", "-c", shell, "rill-pty", ...prefix,
      ...(command ?? [launcher, "chat", "--workspace", workspace, ...args]));
    const target = name + ":0.0";
    const keys = (...names: string[]) => run("send-keys", "-t", target, ...names);
    const type = (text: string) => run("send-keys", "-t", target, "-l", "--", text);
    const screen = (scrollback = false) => run("capture-pane", "-p", "-t", target, ...(scrollback ? ["-S", "-"] : []));
    async function waitFor(pattern: RegExp, { scrollback = false, timeout = 8000 } = {}) {
      const deadline = Date.now() + timeout;
      let output;
      do {
        output = screen(scrollback);
        if (pattern.test(output)) return output;
        await setTimeout(35);
      } while (Date.now() < deadline);
      assert.match(output, pattern);
      return output;
    }
    return {
      keys, type, screen, waitFor,
      async status(pattern = /Project instructions:/) {
        await waitFor(/Ready/);
        type("/session");
        keys("Enter");
        return waitFor(pattern);
      },
      styled: () => run("capture-pane", "-pe", "-t", target),
      send(text: string) { type(text); keys("Enter"); },
      paste(text: string) {
        const result = tmux(["load-buffer", "-b", name, "-"], text);
        assert.equal(result.status, 0, result.stderr);
        run("paste-buffer", "-prd", "-b", name, "-t", target);
      },
      resize(columns: number, rows: number) {
        run("resize-window", "-t", target, "-x", String(columns), "-y", String(rows));
      },
      signal(signal: NodeJS.Signals) {
        const parent = run("display-message", "-p", "-t", target, "#{pane_pid}").trim();
        const result = spawnSync("ps", ["--ppid", parent, "-o", "pid="], { encoding: "utf8" });
        assert.match(result.stdout.trim(), /^\d+$/);
        process.kill(Number(result.stdout.trim()), signal);
      },
    };
  }
  return {
    home, workspace, otherCwd, dir, env, start,
    conversationIds: () => [...localConversations(home, env), ...storedConversations(home)],
    providerSession: (id: string) => /^[1-9][0-9]*$/.test(id) ? storedProviderSession(home, id) : id,
    turns: (id: string) => /^[1-9][0-9]*$/.test(id) ? storedTurns(home, id) : localTurns(home, env, id),
    entries(id: string) {
      if (!/^[1-9][0-9]*$/.test(id)) return localRecords(home, env, id);
      return storedEntries(home, id).flatMap((entry): any[] => entry.kind === "pi.compaction"
        ? [{ type: "compaction", entry }]
        : (entry.model ?? []).map(message => ({ type: "message", message })));
    },
    attach(name: string) {
      const quote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";
      const command = `exec tmux -S ${quote(socket)} -f ${quote(config)} attach-session -t ${quote(name)}`;
      return spawn("script", ["-qefc", command, "/dev/null"], {
        env: { ...env, TERM: "xterm-256color" }, stdio: ["ignore", "ignore", "pipe"],
      });
    },
    detach(name: string) {
      run("detach-client", "-s", name);
    },
    attachCount(name: string) {
      return run("list-clients", "-t", name).trim().split("\n").filter(Boolean).length;
    },
    model(cwd: string, ...args: string[]) {
      return spawnSync(launcher, ["model", ...args], { cwd, env, encoding: "utf8", timeout: 15000 });
    },
    daemon(...args: string[]) {
      return spawnSync(launcher, ["app-server", "daemon", ...args], { cwd: otherCwd, env, encoding: "utf8", timeout: 20000 });
    },
  };
}

export type Pane = ReturnType<ReturnType<typeof terminal>["start"]>;

export function sessionId(screen: string) {
  const id = screen.match(new RegExp(`Session:\\s+(${sessionIdSource})`))?.[1];
  assert.ok(id, screen);
  return id;
}
