import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { readPatchManifest } from "../src/midi-patch.ts";

const BUNDLE_UPSTREAM = "const marker = 'UPSTREAM';\n";
const BUNDLE_PATCHED = "const marker = 'PATCHED';\n";

function installApp(prefix: string) {
  const bin = join(prefix, "bin/pi-roam");
  const packageRoot = join(prefix, "lib/node_modules/@earendil-works/pi-roam");
  const entry = join(packageRoot, "dist/pi-roam.js");
  mkdirSync(dirname(bin), { recursive: true });
  mkdirSync(dirname(entry), { recursive: true });
  symlinkSync("../lib/node_modules/@earendil-works/pi-roam/dist/pi-roam.js", bin);
  writeFileSync(join(packageRoot, "package.json"), JSON.stringify({ name: "@earendil-works/pi-roam", version: "1.12.0" }));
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
  return { bin, entry, packageRoot };
}

function writePatchFiles(root: string) {
  const patchRoot = join(root, "patches/pi-roam/1.12.0");
  mkdirSync(join(patchRoot, "files/plugins"), { recursive: true });
  const source = "export const patched = true;\n";
  writeFileSync(join(patchRoot, "files/plugins/a.ts"), source);
  const sha = (value: string) => createHash("sha256").update(value).digest("hex");
  writeFileSync(join(patchRoot, "manifest.json"), JSON.stringify({
    package: "@earendil-works/pi-roam",
    version: "1.12.0",
    reason: "test",
    files: [
      { path: "plugins/a.ts", upstream: sha("export const upstream = true;\n"), patched: sha(source) },
      {
        path: "dist/bundle.js",
        upstream: sha(BUNDLE_UPSTREAM),
        patched: sha(BUNDLE_PATCHED),
        replacements: [{ before: "'UPSTREAM'", after: "'PATCHED'" }],
      },
    ],
  }));
  return patchRoot;
}

function stagePatchedApp(prefix: string, patchRoot: string) {
  const app = installApp(prefix);
  const patch = readPatchManifest(patchRoot);
  const manifestHash = createHash("sha256").update(patch.bytes).digest("hex");
  for (const file of patch.manifest.files) {
    const relative = file.path.split("/");
    const target = join(app.packageRoot, ...relative);
    mkdirSync(dirname(target), { recursive: true });
    if (file.replacements) {
      let text = BUNDLE_UPSTREAM;
      for (const replacement of file.replacements) text = text.replace(replacement.before, () => replacement.after);
      writeFileSync(target, text);
    } else {
      copyFileSync(join(patch.root, "files", ...relative), target);
    }
  }
  writeFileSync(join(prefix, ".rill-patch.json"), JSON.stringify({
    format: 1,
    package: patch.manifest.package,
    version: patch.manifest.version,
    manifest: manifestHash,
    files: patch.manifest.files.map(({ path, patched }) => ({ path, patched })),
  }, null, 2) + "\n", { mode: 0o600 });
  return app;
}

function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "rill midi "));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const prefix = join(home, ".local/share/rill-midi");
  const staged = join(home, ".local/share/rill-midi-patched");
  const data = join(home, ".rill/roam");
  const project = join(home, "project");
  const records = [".pi/settings.json", "project/.pi/mcp.json", ".rill/runtime.sqlite", ".config/pi/pi.json"];
  for (const file of records) {
    mkdirSync(dirname(join(home, file)), { recursive: true, mode: 0o700 });
    writeFileSync(join(home, file), file);
  }
  // The launcher resolves its patch beside its source files. Run a temporary copy with a small
  // synthetic patch so the tests do not depend on the installed Pi Roam release.
  const root = join(home, "agent");
  mkdirSync(join(root, "packages/cli/src"), { recursive: true });
  copyFileSync(resolve("rill"), join(root, "rill"));
  chmodSync(join(root, "rill"), 0o755);
  for (const file of ["midi.ts", "midi-patch.ts", "midi-plugin.ts", "midi-managed.ts", "midi-plugin-lifecycle.ts", "midi-profile.ts", "midi-compat.ts", "midi-backup.ts", "midi-upgrade.ts"]) {
    copyFileSync(resolve("packages/cli/src", file), join(root, "packages/cli/src", file));
  }
  symlinkSync(resolve("packages/midi"), join(root, "packages/midi"));
  mkdirSync(join(root, "docs"), { recursive: true });
  symlinkSync(resolve("docs/assets"), join(root, "docs/assets"));
  const app = stagePatchedApp(staged, writePatchFiles(root));
  installApp(prefix);
  const syntheticBin = join(home, "synthetic-bin");
  mkdirSync(syntheticBin, { recursive: true });
  function runWith(extra: NodeJS.ProcessEnv, ...args: string[]) {
    return spawnSync(join(root, "rill"), ["midi", ...args], {
      cwd: project, encoding: "utf8",
      env: { HOME: home, PATH: `${syntheticBin}:${process.env.PATH}`, PI_CODING_AGENT_DIR: join(home, ".pi"),
        PI_ROAM_PI_DIRS: join(home, "wrong-pi-dirs"), XDG_CONFIG_HOME: join(home, ".config"),
        NODE_OPTIONS: "--require=/missing", OPENAI_API_KEY: "private",
        OPENCODE_API_KEY: "private", OPENCODE_GO_API_KEY: "private",
        MIDI_TEST_MARKER: "synthetic-environment-marker", HTTP_PROXY: "http://127.0.0.1:7890",
        HTTPS_PROXY: "http://127.0.0.1:7891", LANG: "C.UTF-8", NVM_DIR: join(home, "synthetic-nvm"), ...extra },
    });
  }
  function run(...args: string[]) {
    return runWith({}, ...args);
  }
  return {
    run, runWith, home, data, records, prefix, staged, entry: app.entry, syntheticBin,
    packageRoot: join(prefix, "lib/node_modules/@earendil-works/pi-roam"),
  };
}

test("midi uses the installed CLI with inherited user environment and preserves terminal and Pi files", t => {
  const { run, home, data, records, syntheticBin } = fixture(t);
  const customPath = `${syntheticBin}:${process.env.PATH}`;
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
    assert.equal(env.PATH, customPath);
    assert.equal(env.MIDI_TEST_MARKER, "synthetic-environment-marker");
    assert.equal(env.HTTP_PROXY, "http://127.0.0.1:7890");
    assert.equal(env.HTTPS_PROXY, "http://127.0.0.1:7891");
    assert.equal(env.LANG, "C.UTF-8");
    assert.equal(env.NVM_DIR, join(home, "synthetic-nvm"));
    for (const key of ["OPENAI_API_KEY", "OPENCODE_API_KEY", "OPENCODE_GO_API_KEY"]) assert.equal(env[key], "private");
    for (const key of ["PI_CODING_AGENT_DIR", "PI_ROAM_PI_DIRS", "NODE_OPTIONS"]) assert.equal(env[key], undefined);
    for (const key of ["TMPDIR", "XDG_CONFIG_HOME", "XDG_RUNTIME_DIR", "NODE_COMPILE_CACHE"]) {
      assert.ok(env[key].startsWith(data + "/"));
    }
    const policy = JSON.parse(env.PI_ROAM_DISCOVERY);
    assert.deepEqual(policy.agentsFiles, {
      roots: [{ path: "<folder>", source: "workingFolder" }],
      names: ["AGENTS.md", "CLAUDE.md"],
      links: "refuse",
    });
    assert.deepEqual(policy.mcpFiles, { machine: false, project: false });
    assert.deepEqual(policy.templates, { roots: [] });
    assert.deepEqual(policy.files, { exclude: [".pi"] });
  }
  assert.deepEqual(JSON.parse(run("--version").stdout).args, ["--version"]);
  assert.equal(JSON.parse(run("paths", "--json").stdout).data, data);
  for (const file of records) assert.equal(readFileSync(join(home, file), "utf8"), file);
  assert.equal(existsSync(join(home, ".rill/skills")), true);
});

test("midi reuses a private Tavily config through its native variable without logging the key", t => {
  const { runWith, home } = fixture(t);
  const configDir = join(home, ".tavily");
  mkdirSync(configDir, { mode: 0o700 });
  writeFileSync(join(configDir, "config.json"), JSON.stringify({ api_key: "tvly-synthetic-file-key" }), { mode: 0o600 });
  const fromFile = runWith({}, "status");
  assert.equal(fromFile.status, 0, fromFile.stderr);
  assert.equal(JSON.parse(fromFile.stdout).env.TAVILY_API_KEY, "tvly-synthetic-file-key");
  assert.doesNotMatch(fromFile.stderr, /tvly-synthetic-file-key/);
  const fromEnv = runWith({ TAVILY_API_KEY: "tvly-synthetic-env-key" }, "status");
  assert.equal(JSON.parse(fromEnv.stdout).env.TAVILY_API_KEY, "tvly-synthetic-env-key");
  chmodSync(join(configDir, "config.json"), 0o644);
  const readable = runWith({}, "status");
  assert.equal(JSON.parse(readable.stdout).env.TAVILY_API_KEY, undefined);
  chmodSync(join(configDir, "config.json"), 0o600);
  writeFileSync(join(configDir, "config.json"), "private invalid JSON", { mode: 0o600 });
  const invalid = runWith({}, "status");
  assert.equal(invalid.status, 0, invalid.stderr);
  assert.equal(JSON.parse(invalid.stdout).env.TAVILY_API_KEY, undefined);
  assert.doesNotMatch(invalid.stdout + invalid.stderr, /private invalid/);
});

test("midi computes ordered Skill roots from project, RILL_SKILLS_DIRS, .rill and .agents", t => {
  const { run, runWith, home } = fixture(t);
  const first = join(home, "extra-one");
  const second = join(home, "extra-two");
  const result = runWith({ RILL_SKILLS_DIRS: `${first}:${second}:${first}` }, "status");
  assert.equal(result.status, 0, result.stderr);
  const policy = JSON.parse(JSON.parse(result.stdout).env.PI_ROAM_DISCOVERY);
  assert.deepEqual(policy.skills.roots, [
    { path: "<folder>/.agents/skills", source: "project", loose: false, links: "refuse" },
    { path: first, source: "user", loose: false, links: "refuse" },
    { path: second, source: "user", loose: false, links: "refuse" },
    { path: join(home, ".rill", "skills"), source: "user", loose: false, links: "refuse" },
    { path: join(home, ".agents", "skills"), source: "user", loose: false, links: "refuse" },
  ]);
  for (const value of ["relative-skills", join(home, ".pi", "skills")]) {
    const rejected = runWith({ RILL_SKILLS_DIRS: value }, "status");
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /absolute paths|\.pi path/);
  }
});

test("midi requires a verified patched copy and rejects package changes", t => {
  const { run, home, prefix, staged, packageRoot } = fixture(t);
  assert.equal(run("patch", "status").status, 0);
  rmSync(staged, { recursive: true, force: true });
  assert.match(run("status").stderr, /patch is not ready.*patch apply/i);
  const notApplied = run("patch", "status");
  assert.equal(notApplied.status, 1);
  assert.match(notApplied.stdout, /not present/);
  const apply = run("patch", "apply");
  assert.equal(apply.status, 1);
  assert.match(apply.stderr, /does not match the patch/);
  assert.equal(existsSync(staged), false);

  writeFileSync(join(packageRoot, "package.json"), JSON.stringify({ name: "@earendil-works/pi-roam", version: "1.12.1" }));
  assert.match(run("status").stderr, /Incompatible @earendil-works\/pi-roam release 1\.12\.1/);
  const incompatible = run("patch", "status");
  assert.equal(incompatible.status, 1);
  assert.match(incompatible.stdout, /Incompatible/);
  const incompatibleApply = run("patch", "apply");
  assert.equal(incompatibleApply.status, 1);
  assert.match(incompatibleApply.stderr, /Incompatible @earendil-works\/pi-roam release 1\.12\.1/);
  assert.equal(existsSync(join(prefix, "bin/pi-roam")), true);
  assert.equal(existsSync(join(home, ".local/share/rill-midi-patched")), false);
});

test("midi refuses profile overrides, linked directories, unknown profiles and conflicting paths", t => {
  const { run, home, data, entry, packageRoot } = fixture(t);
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
  assert.equal(existsSync(join(packageRoot, "dist/pi-roam.js")), true);
});

test("midi enables prompt and MCP, migrates the old locked profile and rejects changed settings", t => {
  const { run, data } = fixture(t);
  assert.match(run("login").stderr, /Usage/);
  assert.match(run("login", "--radius").stderr, /Usage/);
  assert.match(run("login", "--link", "--host", "0.0.0.0").stderr, /Usage/);
  assert.match(run("login", "--link").stderr, /private terminal/);
  assert.equal(run("start").status, 0);
  const path = join(data, "pi.json");
  const config = JSON.parse(readFileSync(path, "utf8"));
  const expected = {
    host: "127.0.0.1",
    plugins: { off: ["pi.shell-env", "pi.ssh", "pi.radius"] },
  };
  assert.deepEqual(config, expected);
  const previous = {
    host: "127.0.0.1",
    plugins: { off: ["pi.prompt", "pi.mcp", "pi.shell-env", "pi.ssh", "pi.radius"] },
  };
  writeFileSync(path, JSON.stringify(previous));
  assert.equal(run("start").status, 0);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), expected);
  for (const contents of [
    JSON.stringify({ ...config, host: "0.0.0.0" }),
    JSON.stringify({ ...config, plugins: { ...config.plugins, on: ["pi.prompt"] } }),
    JSON.stringify({ ...config, plugins: { off: ["pi.shell-env", "pi.ssh"] } }),
    "private invalid JSON",
  ]) {
    writeFileSync(path, contents);
    const result = run("restart");
    assert.match(result.stderr, /Unverified Pi configuration/);
    assert.doesNotMatch(result.stderr, /private invalid/);
    assert.equal(readFileSync(path, "utf8"), contents);
  }
});

test("midi restart preserves native server, worker and vault files", t => {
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
  assert.doesNotMatch(result.stdout + result.stderr, /synthetic private record/);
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
