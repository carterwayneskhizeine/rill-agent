import { method, obj, oneOf, Server, str, nul, SessionId, union } from "@earendil-works/pi-roam/v1";
import { midi } from "./plugin.ts";

export const primary = midi.preference<SessionId | null>("primary", {
  version: 1,
  schema: union([SessionId, nul()]),
  default: null,
});

export type RecallStatus = "ok" | "empty" | "missing" | "partial" | "pending" | "denied" | "blocked" | "too_large";
export type RecallRecord = {
  id: string;
  kind: string;
  date: string;
  source: string;
  text?: string;
  version?: number;
  revision?: string;
};
export type RecallResult = {
  status: RecallStatus;
  state: string;
  message?: string;
  records?: RecallRecord[];
  unavailable?: string[];
  core?: string;
};

export const memory = midi.remote("memory", {
  version: 1,
  params: {},
  hostAddress: () => Server(),
  admission: obj({}),
  methods: {
    manage: method(obj({
      action: oneOf("list", "save", "correct", "forget", "link", "import", "export", "state", "status", "restore", "review"),
      kind: oneOf("note", "fact", "preference", "plan", "event"),
      scope: str(), date: str(), text: str(), id: str(), revision: str(), version: str(),
    }), str()),
  },
});

export const recall = midi.remote("recall", {
  version: 1, params: {}, hostAddress: () => Server(),
  admission: obj({ session: SessionId }),
  methods: {
    resolve: method(obj({ person: str(), provider: str(), operation: str(), query: str(), turn: str() }), str()),
  },
});

export type Grant = {
  session: string;
  provider: string;
  person: string;
  scope: string;
  core?: { id: string; revision: string };
  proposal?: { action: string; text: string; id: string; revision: string; turn: string };
};

export const permissions = midi.remote("permissions", {
  version: 1, params: {}, hostAddress: () => Server(), admission: obj({}),
  methods: {
    access: method(obj({ action: oneOf("list", "allow", "remove", "core", "dismiss"), key: str(), scope: str(), id: str(), revision: str() }), str()),
  },
});
