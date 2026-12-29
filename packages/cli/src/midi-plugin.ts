import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function deployMidi(data: string) {
  const source = new URL("../../midi/", import.meta.url);
  const plugins = join(data, "plugins");
  mkdirSync(plugins, { recursive: true, mode: 0o700 });
  const target = join(plugins, "rill-midi");
  const updating = existsSync(target);
  if (updating && !existsSync(join(target, ".rill-plugin"))) {
    throw new Error(`Refusing to replace an unmanaged plugin at ${target}`);
  }
  const stage = mkdtempSync(join(data, "tmp/midi-"));
  const next = join(stage, "next");
  const previous = join(stage, "previous");
  mkdirSync(next);
  for (const name of ["plugin.json", "plugin.ts", "contract.ts", "server.ts", "worker.ts", "prompt.ts", "identity.ts", "web.tsx"]) {
    writeFileSync(join(next, name), readFileSync(new URL(name, source)));
  }
  const logo = readFileSync(new URL("../../docs/assets/rill-logo.png", source)).toString("base64");
  writeFileSync(join(next, "logo.ts"), `export const logo = "data:image/png;base64,${logo}";\n`);
  writeFileSync(join(next, ".rill-plugin"), "");
  if (updating) renameSync(target, previous);
  try {
    renameSync(next, target);
  } catch (error) {
    if (updating) renameSync(previous, target);
    throw error;
  }
  rmSync(stage, { recursive: true });
}
