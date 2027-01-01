import { method, obj, Server, Session, str, nul, SessionId, union } from "@earendil-works/pi-roam/v1";
import { midi } from "./plugin.ts";

export const primary = midi.preference<SessionId | null>("primary", {
  version: 1,
  schema: union([SessionId, nul()]),
  default: null,
});

export type RecallStatus = "ok" | "empty" | "missing" | "partial" | "pending" | "denied" | "blocked" | "too_large" | "error";
export type RecallRecord = {
  path: string;
  title: string;
  category?: string;
  core?: boolean;
  version?: number;
  updatedAt?: number;
  text?: string;
  excerpt?: string;
  evidence?: string;
  session?: string;
  entry?: string;
  legacyId?: string;
};
export type RecallResult = {
  status: RecallStatus;
  state: string;
  message?: string;
  records?: RecallRecord[];
  unavailable?: string[];
  core?: string;
};

export const mainChat = midi.remote("main-chat", {
  version: 1,
  params: {},
  hostAddress: () => Server(),
  admission: obj({}),
  methods: {
    open: method(obj({}), str()),
    resolve: method(obj({ person: str() }), str()),
  },
});

export const memory = midi.remote("memory", {
  version: 3,
  params: {},
  hostAddress: () => Server(),
  admission: obj({}),
  methods: {
    manage: method(obj({
      action: str(), path: str(), title: str(), description: str(), content: str(), links: str(),
      expectedVersion: str(), changeId: str(), side: str(), query: str(), paused: str(), text: str(), limit: str(),
      newPath: str(), sha: str(), remote: str(), commitPath: str(),
    }), str()),
  },
});

export const recall = midi.remote("recall", {
  version: 2,
  params: {},
  hostAddress: () => Server(),
  admission: obj({ session: SessionId }),
  methods: {
    resolve: method(obj({ person: str(), provider: str(), operation: str(), query: str(), turn: str() }), str()),
  },
});

export const learning = midi.remote("learning", {
  version: 1,
  params: {},
  hostAddress: () => Server(),
  admission: obj({ session: SessionId }),
  methods: {
    resolve: method(obj({ person: str(), operation: str(), data: str() }), str()),
  },
});

export const memoryWorker = midi.remote("memory-worker", {
  version: 2,
  params: { session: SessionId },
  hostAddress: ({ session }) => Session({ session }),
  admission: obj({}),
  methods: {
    catchUp: method(obj({ person: str() }), str()),
    experiences: method(obj({ person: str(), entries: str(), query: str() }), str()),
    verifySource: method(obj({ person: str(), entry: str(), quote: str() }), str()),
  },
});
