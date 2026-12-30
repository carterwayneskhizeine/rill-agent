import { execFileSync, spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { applyRoamPatch, roamPatchStatus, verifyRoamPatch } from "./midi-patch.ts";
import { deployMidi } from "./midi-plugin.ts";

const usage = `Midi Rill

Usage: rill midi --version | paths [--json] | status
       rill midi patch status|apply
       rill midi plugin install|on|off|list
       rill midi login --link
       rill midi start|server [--port N]
       rill midi restart [--port N] [--wait SECONDS]
       rill midi stop [--wait SECONDS]`;

function checkArguments(command: string, args: string[]) {
  if (command === "patch" && args.length === 1 && ["status", "apply"].includes(args[0])) return;
  if (command === "plugin" && args.length === 1 && ["install", "on", "off", "list"].includes(args[0])) return;
  if (command === "login" && args.length === 1 && args[0] === "--link") return;
  if (command === "paths" && args.length === 1 && args[0] === "--json") return;
  if (!["--version", "version", "paths", "status", "start", "server", "restart", "stop"].includes(command)) {
    throw new Error(usage);
  }
  const options = new Set<string>();
  if (["start", "server", "restart"].includes(command)) options.add("--port");
  if (["stop", "restart"].includes(command)) options.add("--wait");
  for (let i = 0; i < args.length; i += 2) {
    const option = args[i];
    const value = args[i + 1];
    if (!options.delete(option)) throw new Error(usage);
    const valid = option === "--port"
      ? /^\d{1,5}$/.test(value) && Number(value) <= 65535
      : /^\d{1,4}(\.\d+)?$/.test(value) && Number(value) >= 1;
    if (!valid) throw new Error(usage);
  }
}

function privateDirectory(path: string) {
  if (!lstatSync(path, { throwIfNoEntry: false })) mkdirSync(path, { mode: 0o700 });
  const info = lstatSync(path);
  if (!info.isDirectory() || info.uid !== process.getuid!() || (info.mode & 0o077)) {
    throw new Error(`Expected a private directory owned by this user at ${path}`);
  }
}

// Check links before descending. Roam can follow configuration links outside --dir.
function checkTree(path: string) {
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const file = join(path, entry.name);
    if (entry.isSymbolicLink() || (entry.isFile() && lstatSync(file).nlink > 1) || entry.name === ".pi") {
      throw new Error(`Unsafe Roam profile entry: ${file}`);
    }
    if (entry.isDirectory()) checkTree(file);
  }
}

// File switches lock these plugins off even if the owner previously enabled them in the UI. The previous profile kept
// prompt and MCP off; an existing profile with exactly that value is migrated to this one.
const profile = {
  host: "127.0.0.1",
  plugins: { off: ["pi.shell-env", "pi.ssh", "pi.radius"] },
};
const previousProfile = {
  host: "127.0.0.1",
  plugins: { off: ["pi.prompt", "pi.mcp", "pi.shell-env", "pi.ssh", "pi.radius"] },
};

function writeConfig(path: string, data: unknown) {
  const temp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(temp, JSON.stringify(data, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  try {
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

function checkConfig(data: string) {
  const path = join(data, "pi.json");
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) {
    writeConfig(path, profile);
    return;
  }
  if (info.isFile() && info.uid === process.getuid!() && !(info.mode & 0o077)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      // A parser diagnostic could contain private configuration values.
      throw new Error(`Unverified Pi configuration: ${path}`);
    }
    if (isDeepStrictEqual(parsed, profile)) return;
    if (isDeepStrictEqual(parsed, previousProfile)) {
      writeConfig(path, profile);
      return;
    }
  }
  throw new Error(`Unverified Pi configuration: ${path}`);
}

function ensureSkillsDirectory(root: string) {
  const path = join(root, "skills");
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) {
    mkdirSync(path, { mode: 0o700 });
    return;
  }
  if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid!()) {
    throw new Error(`Unsafe Rill skills directory: ${path}`);
  }
}

function configuredSkillDirs(raw: string | undefined) {
  if (!raw) return [];
  return raw.split(delimiter).map((entry) => entry.trim()).filter(Boolean);
}

// The roots and names Midi Rill's native prompt and MCP plugins may touch. Every root not tied to the working folder is
// absolute in the owner's real home, computed before the private child HOME is set.
function midiPolicy(home: string) {
  const extra = configuredSkillDirs(process.env.RILL_SKILLS_DIRS).map((raw) => {
    if (!isAbsolute(raw)) throw new Error("RILL_SKILLS_DIRS entries must be absolute paths");
    const path = resolve(raw);
    if (path.split("/").includes(".pi")) throw new Error("RILL_SKILLS_DIRS must not name a .pi path");
    return path;
  });
  const seen = new Set<string>();
  const roots = [
    { path: "<folder>/.agents/skills", source: "project", loose: false, links: "refuse" },
    ...extra.flatMap((path) => {
      if (seen.has(path)) return [];
      seen.add(path);
      return [{ path, source: "user", loose: false, links: "refuse" }];
    }),
    { path: join(home, ".rill", "skills"), source: "user", loose: false, links: "refuse" },
    { path: join(home, ".agents", "skills"), source: "user", loose: false, links: "refuse" },
  ];
  return {
    agentsFiles: {
      roots: [{ path: "<folder>", source: "workingFolder" }],
      names: ["AGENTS.md", "CLAUDE.md"],
      links: "refuse",
    },
    skills: { roots },
    templates: { roots: [] },
    mcpFiles: { machine: false, project: false },
    files: { exclude: [".pi"] },
  };
}

function run([command, ...args]: string[]) {
  if (!command || command === "--help" || command === "-h") return console.log(usage);
  checkArguments(command, args);
  if (command === "login" && !process.stdout.isTTY) {
    throw new Error("Request an owner link in a private terminal without output redirection");
  }
  const home = process.env.HOME;
  if (!home || home === "/" || home !== resolve(home) || home.split("/").includes(".pi") || realpathSync(home) !== home) {
    throw new Error("Unsafe HOME: use an absolute home directory without links or .pi components");
  }

  if (command === "patch") {
    if (args[0] === "apply") {
      const applied = applyRoamPatch({ home });
      console.log(`Applied @earendil-works/pi-roam ${applied.manifest.version} patch to ${applied.prefix}`);
      return;
    }
    const status = roamPatchStatus({ home });
    console.log(status.message);
    if (status.state !== "applied") process.exitCode = 1;
    return;
  }

  const prefix = join(home, ".local/share/rill-midi");
  const officialBin = join(prefix, "bin/pi-roam");
  const officialEntry = join(prefix, "lib/node_modules/@earendil-works/pi-roam/dist/pi-roam.js");
  if (!lstatSync(officialBin, { throwIfNoEntry: false })) {
    throw new Error(`Install @earendil-works/pi-roam with npm install -g --prefix "${prefix}" @earendil-works/pi-roam`);
  }
  if (realpathSync(dirname(officialBin)) !== dirname(officialBin) || realpathSync(officialBin) !== officialEntry) {
    throw new Error(`Unexpected Pi Roam installation at ${officialBin}`);
  }
  const staged = verifyRoamPatch({ home });
  const bin = staged.bin;
  accessSync(bin, constants.X_OK);

  const root = join(home, ".rill");
  const data = join(root, "roam");
  privateDirectory(root);
  ensureSkillsDirectory(root);
  privateDirectory(data);
  checkTree(data);
  const marker = join(data, ".rill-profile");
  if (!readdirSync(data).length) writeFileSync(marker, "", { flag: "wx" });
  if (!lstatSync(marker, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`Refusing to adopt an existing directory: ${data}`);
  }

  const childHome = join(data, "home");
  const tmp = join(data, "tmp");
  privateDirectory(childHome);
  privateDirectory(tmp);
  const env = {
    HOME: childHome, PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
    TMPDIR: tmp, XDG_RUNTIME_DIR: tmp, NODE_COMPILE_CACHE: join(data, "cache/node"),
    XDG_CONFIG_HOME: join(childHome, "config"), XDG_CACHE_HOME: join(childHome, "cache"),
    XDG_DATA_HOME: join(childHome, "data"), XDG_STATE_HOME: join(childHome, "state"),
    PI_ROAM_DISCOVERY: JSON.stringify(midiPolicy(home)),
  };
  process.chdir(childHome);
  const dir = ["--dir", data];
  if (command === "--version" || command === "version") {
    process.execve!(bin, [bin, "--version"], env);
  }

  const paths = execFileSync(bin, ["paths", "--json", ...dir], { env, encoding: "utf8" });
  const expected = {
    config: data, data, state: data, cache: join(data, "cache"), plugins: [join(data, "plugins")],
    log: join(data, "logs/server.log"), sources: join(data, "plugin-sources"), copies: join(data, "plugin-copies"),
  };
  if (!isDeepStrictEqual(JSON.parse(paths), expected)) throw new Error(`Unexpected Pi Roam paths for ${data}`);
  if (command === "paths" && args.length) return process.stdout.write(paths);

  if (["start", "server", "restart", "login", "plugin"].includes(command)) {
    // The file vault keeps its key beside the data directory.
    for (const name of readdirSync(root)) {
      if (name.startsWith(".roam.secrets-key-")) {
        const vault = join(root, name);
        privateDirectory(vault);
        checkTree(vault);
      }
    }
    if (lstatSync("/etc/pi", { throwIfNoEntry: false })) throw new Error("Unverified device policy: /etc/pi");
    checkConfig(data);
    if (command === "plugin") {
      if (args[0] === "install") {
        execFileSync(bin, ["status", ...dir], { env, stdio: "ignore" });
        deployMidi(data);
        process.execve!(bin, [bin, "apply", ...dir], env);
      }
      if (args[0] !== "list") args.push("rill.midi");
      process.execve!(bin, [bin, command, ...args, ...dir], env);
    }
    args.push("--host", profile.host);

    // Native starts print a fresh owner link. Only explicit login may display one.
    if (command === "server") {
      process.execve!("/bin/sh", ["sh", "-c", 'exec "$@" >/dev/null', "sh", bin, command, ...dir, ...args], env);
    }
    if (command === "start" || command === "restart") {
      const result = spawnSync(bin, [command, ...dir, ...args], { env, stdio: ["ignore", "ignore", "inherit"] });
      if (result.error) throw result.error;
      if (result.status !== 0) return process.exit(result.status ?? 1);
      process.execve!(bin, [bin, "status", ...dir], env);
    }
  }
  process.execve!(bin, [bin, command, ...dir, ...args], env);
}

try {
  run(process.argv.slice(2));
} catch (error) {
  console.error("rill midi:", (error as Error).message);
  process.exitCode = 1;
}
