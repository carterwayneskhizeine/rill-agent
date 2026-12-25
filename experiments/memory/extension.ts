import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { ProjectTools } from "../../src/memory/context.ts";
import { installMemory } from "../../src/memory/tools.ts";
import { openStore } from "./config.ts";

export default function memory(pi: ExtensionAPI, project?: ProjectTools) {
  installMemory(pi, openStore(), project);
}
