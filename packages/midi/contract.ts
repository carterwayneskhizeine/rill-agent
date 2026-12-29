import { nul, SessionId, union } from "@earendil-works/pi-roam/v1";
import { midi } from "./plugin.ts";

export const primary = midi.preference<SessionId | null>("primary", {
  version: 1,
  schema: union([SessionId, nul()]),
  default: null,
});
