import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const MIDI_PLUGIN_FILES = [
  "plugin.json", "plugin.ts", "contract.ts", "server.ts", "memory.ts", "memory-format.ts", "memory-git.ts", "safety.ts", "reflection.ts", "worker.ts", "prompt.ts", "identity.ts", "graph.ts", "memory-view.ts", "web.tsx",
] as const;

/** Writes the bundled Rill plugin source and its generated logo into an empty directory. */
export function copyMidiPluginSource(target: string) {
  const source = new URL("../../midi/", import.meta.url);
  mkdirSync(target, { recursive: true, mode: 0o700 });
  for (const name of MIDI_PLUGIN_FILES) {
    writeFileSync(join(target, name), readFileSync(new URL(name, source)));
  }
  const logo = readFileSync(new URL("../../docs/assets/rill-logo.png", source)).toString("base64");
  writeFileSync(join(target, "logo.ts"), `export const logo = "data:image/png;base64,${logo}";\n`);
}

export function deployMidi(data: string) {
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
  copyMidiPluginSource(next);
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
