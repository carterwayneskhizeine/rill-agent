import { execFileSync, spawnSync } from "node:child_process";
import { accessSync, constants, lstatSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { applyRoamPatch, officialPrefix, roamPatchStatus, verifyRoamPatch } from "./midi-patch.ts";
import { deployMidiPlugin, runNativeApplyCommand, runNativePluginCommand } from "./midi-plugin-lifecycle.ts";
import {
  assertSafeHome,
  buildRoamEnvironment,
  checkConfig,
  checkDevicePolicy,
  checkVaultDirectories,
  prepareRoamData,
  profile,
  verifyRoamPaths,
} from "./midi-profile.ts";
import { assertNoIncompleteUpgrade, runMidiUpgradeCommand } from "./midi-upgrade.ts";

const usage = `Midi Rill

Usage: rill midi --version | paths [--json] | status
       rill midi patch status|apply
       rill midi plugin install <source> [--yes]
       rill midi plugin list|sources|check-updates [--json]
       rill midi plugin update [<source>] | remove <source> | retry <source>
       rill midi plugin on|off <plugin-name>... [--only]
       rill midi rill install|update | on|off
       rill midi apply
       rill midi login --link
       rill midi start|server [--port N]
       rill midi restart [--port N] [--wait SECONDS]
       rill midi stop [--wait SECONDS]
       rill midi upgrade [--check]
       rill midi rollback [--backup ID]`;

const PLUGIN_ACTIONS = new Set(["install", "list", "sources", "check-updates", "update", "remove", "retry", "on", "off"]);
const PLUGIN_NAMES = /^[a-z0-9][a-z0-9._-]*$/i;

function checkArguments(command: string, args: string[]) {
  if (command === "patch" && args.length === 1 && ["status", "apply"].includes(args[0])) return;
  if (command === "plugin") {
    const [action, ...rest] = args;
    if (!action || !PLUGIN_ACTIONS.has(action)) throw new Error(usage);
    if (rest.some((value) => /^--(?:dir|pi|host)(?:=|$)/.test(value))) throw new Error(usage);
    if (action === "list" || action === "sources" || action === "check-updates") {
      if (rest.length === 0 || (rest.length === 1 && rest[0] === "--json")) return;
      throw new Error(usage);
    }
    if (action === "install") {
      if (rest.length >= 1 && rest.length <= 2 && rest.filter((value) => value === "--yes").length === rest.length - 1 && !rest[0].startsWith("--")) return;
      throw new Error(usage);
    }
    if (action === "update") {
      if (rest.length <= 1 && !rest.some((value) => value.startsWith("--"))) return;
      throw new Error(usage);
    }
    if (action === "remove" || action === "retry") {
      if (rest.length === 1 && !rest[0].startsWith("--")) return;
      throw new Error(usage);
    }
    if (action === "on" || action === "off") {
      const names = rest.filter((value) => value !== "--only");
      if (
        names.length > 0 && names.every((value) => PLUGIN_NAMES.test(value)) &&
        rest.filter((value) => value === "--only").length <= 1
      ) return;
      throw new Error(usage);
    }
    throw new Error(usage);
  }
  if (command === "rill") {
    if (args.length === 1 && ["install", "update", "on", "off"].includes(args[0])) return;
    throw new Error(usage);
  }
  if (command === "apply" && args.length === 0) return;
  if (command === "login" && args.length === 1 && args[0] === "--link") return;
  if (command === "paths" && args.length === 0) return;
  if (command === "paths" && args.length === 1 && args[0] === "--json") return;
  if (command === "upgrade" && (args.length === 0 || (args.length === 1 && args[0] === "--check"))) return;
  if (command === "rollback" && (args.length === 0 || (args.length === 2 && args[0] === "--backup" && /^[A-Za-z0-9._-]+$/.test(args[1])))) return;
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

async function run([command, ...args]: string[]) {
  if (!command || command === "--help" || command === "-h") return console.log(usage);
  checkArguments(command, args);
  const cwd = process.cwd();
  const home = assertSafeHome(process.env.HOME);
  if (command === "upgrade" || command === "rollback") {
    await runMidiUpgradeCommand(command, args, { home });
    return;
  }
  if (command === "login" && !process.stdout.isTTY) {
    throw new Error("Request an owner link in a private terminal without output redirection");
  }
  assertNoIncompleteUpgrade(home, { allowServiceStart: command === "server" });

  if (command === "patch") {
    if (args[0] === "apply") {
      const applied = applyRoamPatch({ home });
      console.log(`Applied @earendil-works/pi-roam ${applied.version} adaptation to ${applied.prefix}`);
      return;
    }
    const status = roamPatchStatus({ home });
    console.log(status.message);
    if (status.state !== "applied") process.exitCode = 1;
    return;
  }

  const prefix = officialPrefix(home);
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

  const paths = prepareRoamData(home);
  const data = paths.data;
  const env = buildRoamEnvironment(paths, home);
  const dir = ["--dir", data];
  if (command === "--version" || command === "version") {
    process.execve!(bin, [bin, "--version"], env);
  }

  const pathsJson = verifyRoamPaths(bin, env, data);
  if (command === "paths" && args.length) return process.stdout.write(pathsJson);

  if (["start", "server", "restart", "login", "plugin", "rill", "apply"].includes(command)) {
    checkVaultDirectories(paths.root);
    checkDevicePolicy();
    checkConfig(data);
    if (command === "plugin") {
      const status = await runNativePluginCommand({ home, bin, env, data, args, cwd });
      if (status !== 0) process.exitCode = status;
      return;
    }
    if (command === "apply") {
      const status = await runNativeApplyCommand({ home, bin, env, data, cwd });
      if (status !== 0) process.exitCode = status;
      return;
    }
    if (command === "rill") {
      if (args[0] === "install" || args[0] === "update") {
        const status = await deployMidiPlugin({ home, bin, env, data });
        if (status !== 0) process.exitCode = status;
        return;
      }
      const status = await runNativePluginCommand({ home, bin, env, data, args: [args[0], "rill.midi"], cwd });
      if (status !== 0) process.exitCode = status;
      return;
    }
    process.chdir(paths.childHome);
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
  process.chdir(paths.childHome);
  process.execve!(bin, [bin, command, ...dir, ...args], env);
}

try {
  await run(process.argv.slice(2));
} catch (error) {
  console.error("rill midi:", (error as Error).message);
  process.exitCode = 1;
}
