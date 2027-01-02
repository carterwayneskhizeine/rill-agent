import type { SessionLocation, SessionView } from "../../agent/src/session.ts";
import type { TurnEvent } from "../../agent/src/execute.ts";
import { call, runTurn, launchSettings } from "./runtime-client.ts";
import type { ChatBackend, CompactRequest, SessionSummary, TranscriptRow } from "./backend.ts";

export function createDaemonBackend(): ChatBackend {
  return {
    kind: "daemon",

    async main(location, signal) {
      return call("main", [location], { signal });
    },

    async list(location, signal) {
      return await call("list", [location], { signal }) as SessionSummary[];
    },

    async read(id, location, signal) {
      return call("read", [id, location], { signal });
    },

    async rename(id, location, name, signal) {
      return call("rename", [id, location, name], { signal });
    },

    async transcript(id, location, signal) {
      return await call("transcript", [id, location], { signal }) as TranscriptRow[];
    },

    async branch(id, location, at, signal) {
      let target: number | undefined;
      if (at !== undefined) {
        if (typeof at === "number") target = at;
        else if (/^[1-9][0-9]*$/.test(at)) target = Number(at);
        else throw new Error("Use a conversation message number.");
      }
      return call("branch", [id, location, target], { signal });
    },

    async compact(id, location, request: CompactRequest, signal) {
      const settings = request.settings ?? launchSettings();
      return call("compact", [id, {
        ...location, prompt: request.prompt ?? "", model: request.model,
        expectedProvider: request.expectedProvider, windowLimit: request.windowLimit, settings,
      }], { signal });
    },

    async run(options, signal, emit, saved = true, permission) {
      await runTurn(options, signal, emit, saved, {
        ...(permission?.approve ? { approve: permission.approve } : {}),
        ...(permission?.onOpen ? { onOpen: permission.onOpen } : {}),
      });
    },
  };
}

export type { SessionLocation, SessionView, TurnEvent };
