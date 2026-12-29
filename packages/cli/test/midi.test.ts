import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test, type TestContext } from "node:test";

function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "rill midi "));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const prefix = join(home, ".local/share/rill-midi");
  const bin = join(prefix, "bin/pi-roam");
  const entry = join(prefix, "lib/node_modules/@earendil-works/pi-roam/dist/pi-roam.js");
  const data = join(home, ".rill/roam");
  const project = join(home, "project");
  const records = [".pi/settings.json", "project/.pi/mcp.json", ".rill/runtime.sqlite", ".config/pi/pi.json"];
  for (const file of records) {
    mkdirSync(dirname(join(home, file)), { recursive: true, mode: 0o700 });
    writeFileSync(join(home, file), file);
  }
  mkdirSync(dirname(entry), { recursive: true });
  mkdirSync(dirname(bin));
  symlinkSync(entry, bin);
  writeFileSync(entry, `#!/usr/bin/env node
const args = process.argv.slice(2);
const d = args[args.indexOf("--dir") + 1];
if (args[0] === "paths") {
  console.log(JSON.stringify({config:d, data:d, state:d, cache:d+"/cache", plugins:[d+"/plugins"],
    log:d+"/logs/server.log", sources:d+"/plugin-sources", copies:d+"/plugin-copies"}));
} else {
  const output = JSON.stringify({args, env:process.env, cwd:process.cwd()});
  if (["start", "server", "restart"].includes(args[0])) {
    console.error(output);
    console.log("sensitive startup output");
  } else console.log(output);
  if (args[0] === "stop") process.exitCode = 17;
}`, { mode: 0o700 });
  function run(...args: string[]) {
    return spawnSync(resolve("rill"), ["midi", ...args], {
      cwd: project, encoding: "utf8",
      env: { HOME: home, PATH: process.env.PATH, PI_CODING_AGENT_DIR: join(home, ".pi"),
        XDG_CONFIG_HOME: join(home, ".config"), NODE_OPTIONS: "--require=/missing", OPENAI_API_KEY: "private",
        OPENCODE_API_KEY: "private", OPENCODE_GO_API_KEY: "private" },
    });
  }
  return { run, home, data, records, entry };
}

test("midi uses the installed CLI with a private environment and preserves terminal and Pi files", t => {
  const { run, home, data, records } = fixture(t);
  for (const command of ["start", "server", "restart", "status", "stop"]) {
    const starts = ["start", "server", "restart"].includes(command);
    const flags = starts ? ["--port", "0"] : [];
    if (command === "restart" || command === "stop") flags.push("--wait", "2");
    const result = run(command, ...flags);
    assert.equal(result.status, command === "stop" ? 17 : 0, result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, /sensitive startup output/);
    const { args, env, cwd } = JSON.parse(starts ? result.stderr : result.stdout);
    if (command === "start" || command === "restart") assert.equal(JSON.parse(result.stdout).args[0], "status");
    assert.deepEqual(args, [command, "--dir", data, ...flags, ...(starts ? ["--host", "127.0.0.1"] : [])]);
    assert.equal(cwd, join(data, "home"));
    assert.equal(env.HOME, cwd);
    for (const key of ["PI_CODING_AGENT_DIR", "OPENAI_API_KEY", "NODE_OPTIONS"]) assert.equal(env[key], undefined);
    for (const key of ["TMPDIR", "XDG_CONFIG_HOME", "XDG_RUNTIME_DIR", "NODE_COMPILE_CACHE"]) {
      assert.ok(env[key].startsWith(data + "/"));
    }
  }
  assert.deepEqual(JSON.parse(run("--version").stdout).args, ["--version"]);
  assert.equal(JSON.parse(run("paths", "--json").stdout).data, data);
  for (const file of records) assert.equal(readFileSync(join(home, file), "utf8"), file);
});

test("midi refuses profile overrides, linked directories, unknown profiles and conflicting paths", t => {
  const { run, home, data, entry } = fixture(t);
  for (const args of [["list"], ["start", "--pi", "default"], ["stop", "--dir=/tmp"], ["server", "--port", "--dir"]]) {
    assert.match(run(...args).stderr, /Usage/);
  }
  symlinkSync(join(home, ".pi"), data);
  assert.match(run("status").stderr, /private directory/);
  rmSync(data);
  mkdirSync(data, { mode: 0o700 });
  writeFileSync(join(data, "pi.json"), "{}");
  assert.match(run("start").stderr, /Refusing to adopt/);
  rmSync(join(data, "pi.json"));
  assert.equal(run("status").status, 0);
  writeFileSync(join(data, "pi.json"), "{}");
  assert.match(run("restart").stderr, /Unverified Pi configuration/);
  rmSync(join(data, "pi.json"));
  const vault = join(home, ".rill/.roam.secrets-key-test");
  symlinkSync(join(home, ".pi"), vault);
  assert.match(run("start").stderr, /private directory/);
  rmSync(vault);
  symlinkSync(join(home, ".pi"), join(data, "plugins"));
  assert.match(run("status").stderr, /Unsafe Roam/);
  rmSync(join(data, "plugins"));
  writeFileSync(entry, '#!/usr/bin/env node\nconsole.log(\'{"data":"/other"}\')');
  assert.match(run("stop").stderr, /Unexpected Pi Roam paths/);
  rmSync(join(home, ".local/share/rill-midi/bin/pi-roam"));
  assert.match(run("--version").stderr, /Install @earendil-works/);
});

test("midi locks discovery off, rejects changed settings and keeps login interactive", t => {
  const { run, data } = fixture(t);
  assert.match(run("login").stderr, /Usage/);
  assert.match(run("login", "--radius").stderr, /Usage/);
  assert.match(run("login", "--link", "--host", "0.0.0.0").stderr, /Usage/);
  assert.match(run("login", "--link").stderr, /private terminal/);
  assert.equal(run("start").status, 0);
  const path = join(data, "pi.json");
  const config = JSON.parse(readFileSync(path, "utf8"));
  assert.deepEqual(config, {
    host: "127.0.0.1",
    plugins: { off: ["pi.prompt", "pi.mcp", "pi.shell-env", "pi.ssh", "pi.radius"] },
  });
  for (const contents of [
    JSON.stringify({ ...config, host: "0.0.0.0" }),
    JSON.stringify({ ...config, plugins: { ...config.plugins, on: ["pi.prompt"] } }),
    JSON.stringify({ ...config, plugins: { off: ["pi.prompt"] } }),
    "private invalid JSON",
  ]) {
    writeFileSync(path, contents);
    const result = run("restart");
    assert.match(result.stderr, /Unverified Pi configuration/);
    assert.doesNotMatch(result.stderr, /private invalid/);
    assert.equal(readFileSync(path, "utf8"), contents);
  }
});

test("midi restart preserves native server, worker and vault files without forwarding provider keys", t => {
  const { run, data, home } = fixture(t);
  assert.equal(run("start").status, 0);
  const vault = join(home, ".rill/.roam.secrets-key-test/key");
  const worker = join(data, "workers/session/store.sqlite");
  const files = [join(data, "server/store.sqlite"), worker, worker + "-wal", vault];
  for (const path of files) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, "synthetic private record", { mode: 0o600 });
  }
  const result = run("restart");
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout + result.stderr, /synthetic private record|OPENCODE_API_KEY|OPENCODE_GO_API_KEY/);
  for (const path of files) assert.equal(readFileSync(path, "utf8"), "synthetic private record");

  for (const path of [worker, vault]) {
    rmSync(path);
    symlinkSync(join(home, ".pi/settings.json"), path);
    assert.match(run("restart").stderr, /Unsafe Roam profile entry/);
    rmSync(path);
  }
});

test("Midi deploys only the bundled plugin and forwards its native switches", t => {
  const { run, data } = fixture(t);
  const folder = join(data, "plugins/rill-midi");
  const install = run("plugin", "install");
  assert.equal(install.status, 0, install.stderr);
  assert.deepEqual(JSON.parse(install.stdout).args, ["apply", "--dir", data]);
  assert.equal(JSON.parse(readFileSync(join(folder, "plugin.json"), "utf8")).name, "rill.midi");
  assert.match(readFileSync(join(folder, "logo.ts"), "utf8"), /data:image\/png;base64,/);
  writeFileSync(join(folder, "identity.ts"), "old");
  assert.equal(run("plugin", "install").status, 0);
  assert.equal(readFileSync(join(folder, "identity.ts"), "utf8"), readFileSync("packages/midi/identity.ts", "utf8"));
  for (const action of ["on", "off", "list"]) {
    const names = action === "list" ? [] : ["rill.midi"];
    assert.deepEqual(JSON.parse(run("plugin", action).stdout).args, ["plugin", action, ...names, "--dir", data]);
  }
  assert.equal(run("plugin", "on", "pi.prompt").status, 1);
  assert.equal(run("plugin", "install", "/tmp/another").status, 1);
  rmSync(join(folder, ".rill-plugin"));
  assert.match(run("plugin", "install").stderr, /unmanaged plugin/);
});
