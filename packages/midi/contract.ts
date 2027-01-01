import { method, obj, oneOf, Server, Session, str, nul, SessionId, union } from "@earendil-works/pi-roam/v1";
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
      action: oneOf("list", "save", "correct", "forget", "link", "import", "export", "state", "status", "restore", "review", "review-now", "approve", "dismiss"),
      kind: oneOf("note", "fact", "preference", "plan", "event", "lesson"),
      scope: str(), date: str(), text: str(), id: str(), revision: str(), version: str(), session: str(),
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

export const review = midi.remote("review", {
  version: 1, params: {}, hostAddress: () => Server(),
  admission: obj({ session: SessionId }),
  methods: {
    resolve: method(obj({ person: str(), operation: str(), data: str() }), str()),
  },
});

export const reviewWorker = midi.remote("review-worker", {
  version: 1, params: { session: SessionId }, hostAddress: ({ session }) => Session({ session }),
  admission: obj({}),
  methods: {
    trigger: method(obj({ person: str() }), str()),
  },
});

// Only a complete, unquoted Owner statement can match. Never turn a
// substring of a document, a tool result or an assistant answer into a fact.
export function lastingPreference(text: string) {
  if (/^(?:I (?:generally |always )?prefer (?:short|concise|brief) (?:answers|replies|responses)|Please always keep (?:your )?(?:answers|replies) (?:short|concise)|(?:以后|今后)(?:请)?(?:都)?(?:简短回答|简洁回答)|我(?:一直)?喜欢简短的回答)[.!。！]?$/iu.test(text.trim())) {
    return "concise";
  }
  if (/^(?:I (?:always )?prefer (?:answers|replies) in Chinese|Please always (?:answer|reply) in Chinese|(?:以后|今后)(?:请)?(?:都)?用中文(?:回答|回复))[.!。！]?$/iu.test(text.trim())) return "chinese";
  return undefined;
}

export type LearningPolicy = {
  scopes: string[];
  provider: string;
  model: string;
  save: "auto" | "review";
  since: number;
};
export type Policy = {
  learning?: LearningPolicy;
  mode: "all" | "ask" | "disabled";
  scopes: string[];
  providers: string[];
  core?: { id: string; revision: string };
};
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
    access: method(obj({ action: oneOf("policy", "configure", "list", "allow", "remove", "core", "dismiss"), key: str(), scope: str(), id: str(), revision: str() }), str()),
  },
});
