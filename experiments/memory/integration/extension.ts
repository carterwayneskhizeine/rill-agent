import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { lstatSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { ProjectTools } from "../../../src/memory/context.ts";
import memory from "../extension.ts";
import { check, skill } from "./sample.ts";

function regular(path: unknown, file: string) {
  const absolute = join(process.cwd(), file);
  if (path !== file && path !== absolute) return false;
  try {
    const stat = lstatSync(absolute);
    return stat.isFile() && stat.nlink === 1 && realpathSync(absolute) === absolute;
  } catch {
    return false;
  }
}

export default function project(pi: ExtensionAPI) {
  const resume = "resume.txt";
  const tools: ProjectTools = new Map();
  tools.set("read", input => regular(input.path, resume) || regular(input.path, skill));
  tools.set("edit", input => regular(input.path, resume));
  // The fixed check treats the editable resume as data and never runs its contents.
  tools.set("bash", input => input.command === check && regular(resume, resume));
  memory(pi, tools);
}
