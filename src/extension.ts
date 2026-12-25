import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { openStore } from "./config.ts";
import { installMemory } from "./memory/tools.ts";

export default function rill(pi: ExtensionAPI) {
  installMemory(pi, openStore(), "cli");
}
