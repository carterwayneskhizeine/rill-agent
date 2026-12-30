import { execFileSync, spawnSync } from "node:child_process";
import { accessSync, constants, lstatSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { applyRoamPatch, officialPrefix, roamPatchStatus, verifyRoamPatch } from "./midi-patch.ts";
import { deployMidi } from "./midi-plugin.ts";
import { installManagedPlugin, switchManagedPlugin, updateManagedPlugin } from "./midi-plugin-lifecycle.ts";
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
       rill midi plugin list [--json] | install [coordinator] | on|off [coordinator] | update coordinator
       rill midi login --link
       rill midi start|server [--port N]
       rill midi restart [--port N] [--wait SECONDS]
       rill midi stop [--wait SECONDS]
       rill midi upgrade [--check]
       rill midi rollback [--backup ID]`;

function checkArguments(command: string, args: string[]) {
  if (command === "patch" && args.length === 1 && ["status", "apply"].includes(args[0])) return;
  if (command === "plugin") {
    const [action, ...rest] = args;
    if (!action || !["install", "on", "off", "list", "update"].includes(action)) throw new Error(usage);
    if (action === "list") {
      if (rest.length === 0 || (rest.length === 1 && rest[0] === "--json")) return;
      throw new Error(usage);
    }
    if (action === "update") {
      if (rest.length === 1 && /^[a-z0-9][a-z0-9-]*$/.test(rest[0])) return;
      throw new Error(usage);
    }
    if (rest.length === 0 || (rest.length === 1 && /^[a-z0-9][a-z0-9-]*$/.test(rest[0]))) return;
    throw new Error(usage);
  }
  if (command === "login" && args.length === 1 && args[0] === "--link") return;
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
  const home = assertSafeHome(process.env.HOME);
  if (command === "upgrade" || command === "rollback") {
    await runMidiUpgradeCommand(command, args, { home });
    return;
  }
  if (command === "login" && !process.stdout.isTTY) {
    throw new Error("Request an owner link in a private terminal without output redirection");
  }
  assertNoIncompleteUpgrade(home);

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
  process.chdir(paths.childHome);
  const dir = ["--dir", data];
  if (command === "--version" || command === "version") {
    process.execve!(bin, [bin, "--version"], env);
  }

  const pathsJson = verifyRoamPaths(bin, env, data);
  if (command === "paths" && args.length) return process.stdout.write(pathsJson);

  if (["start", "server", "restart", "login", "plugin"].includes(command)) {
    checkVaultDirectories(paths.root);
    checkDevicePolicy();
    checkConfig(data);
    if (command === "plugin") {
      const action = args[0];
      const name = args.length > 1 ? args[1] : undefined;
      if (name !== undefined && action !== "list") {
        if (action === "install") {
          const result = await installManagedPlugin({ home, id: name });
          console.log(result.message);
          console.log(`Backup: ${result.backupDir}`);
          return;
        }
        if (action === "update") {
          const result = await updateManagedPlugin({ home, id: name });
          console.log(result.message);
          console.log(`Backup: ${result.backupDir}`);
          return;
        }
        if (action === "on" || action === "off") {
          const result = await switchManagedPlugin({ home, id: name, on: action === "on" });
          console.log(result.message);
          return;
        }
      }
      if (action === "install") {
        execFileSync(bin, ["status", ...dir], { env, stdio: "ignore" });
        deployMidi(data);
        process.execve!(bin, [bin, "apply", ...dir], env);
      }
      if (action !== "list") args.push("rill.midi");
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
  await run(process.argv.slice(2));
} catch (error) {
  console.error("rill midi:", (error as Error).message);
  process.exitCode = 1;
}
