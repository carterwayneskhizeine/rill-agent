import { createHash, randomUUID } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { normalizeText, parseReviewOutput, parseReviewVerification, reviewVerificationCandidates, checkCandidate, sanitizeTurns, sanitizeExisting, sourceMap, contentTerms, redactSecrets, looksSecret, looksInjection, REVIEW_KINDS, REVIEW_MAX_TURNS, type ReviewTurn } from "./review.ts";
import { parsePolicy, learningForReviewRun, type RecordReference } from "./policy.ts";
type Value = string | number | null;
interface SqliteExecutor {
  run(sql: string, ...params: Value[]): Promise<void>;
  runCounted(sql: string, ...params: Value[]): Promise<number>;
  get<T extends object>(sql: string, ...params: Value[]): Promise<T | undefined>;
  all<T extends object>(sql: string, ...params: Value[]): Promise<T[]>;
}
interface Database extends SqliteExecutor {
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
  transaction<T>(body: (tx: SqliteExecutor) => Promise<T>): Promise<T>;
}

const kinds = ["fact", "event", "plan", "preference", "note", "inference", "lesson"] as const;
export type Provenance = {
  basis?: string;
  session?: string;
  entry?: string;
  recorded?: string;
  quote?: string;
  tool?: string;
  topic?: string;
  run?: string;
};
export type Tombstone =
  | { kind: "value"; valueHash: string }
  | { kind: "source"; session: string; entry: string }
  | { kind: "topic"; scope: string; topic: string }
  | { kind: "similar"; scope: string; tokens: string[] };
type Input = { kind: typeof kinds[number]; scope: string; date: string; text: string; provenance?: Provenance };
export type Entry = Input & { id: string; version: number; source: string; originRevision: string; revision: string; unavailable?: true };
type Row = Omit<Entry, "text" | "unavailable" | "provenance"> & { body: string | null; file: string | null; linked: number; provenance: string | null };
export type Exclusion = { id: string; version: number; tombstone?: Tombstone };
type Omitted = { id: string; kind: Input["kind"]; scope: string; date: string; source: string; version: number; revision: string; provenance?: Provenance };
type VersionRow = { id: string; version: number; revision: string };
export type Snapshot = {
  schema: 2; kind: "memory-backup"; generation: number;
  records: Entry[]; omitted: Omitted[]; excluded: Exclusion[];
};
export type MemoryState = {
  schema: 2; kind: "memory-state"; generation: number;
  records: VersionRow[]; excluded: Exclusion[]; digest: string;
};
export type RestoreReport = {
  restored: string[];
  skipped: { id: string; reason: string }[];
  generation: number;
};
export type ReviewCandidateRow = {
  id: string;
  createdAt: number;
  kind: typeof kinds[number];
  scope: string;
  date: string;
  text: string;
  quote: string;
  basis: string;
  sourceSession: string;
  sourceEntry: string;
  status: "pending" | "saved" | "dismissed" | "rejected";
  reason?: string;
  recordId?: string;
  existing?: { id: string; version: number; revision: string; kind: string; scope: string; date: string; text: string };
  targets?: NonNullable<ReviewCandidateRow["existing"]>[];
  provenance?: Provenance;
};
export type ReviewRunRow = {
  id: string;
  started: number;
  finished?: number;
  status: "running" | "completed" | "failed" | "rejected" | "cancelled" | "timeout";
  provider: string;
  model: string;
  turns: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  duration: number;
  saved: number;
  pending: number;
  rejected: number;
  duplicates: number;
  error?: string;
};
export type ReviewStatus = {
  pendingCandidates: ReviewCandidateRow[];
  recentChanges: ReviewCandidateRow[];
  recentRuns: ReviewRunRow[];
  totals: { runs: number; input: number; output: number; cacheRead: number; cacheWrite: number; duration: number; saved: number; pending: number; rejected: number; duplicates: number };
  manualPending: boolean;
  failureAt?: number;
};
export type EntryLookup =
  | { status: "ok"; entry: Entry }
  | { status: "empty" }
  | { status: "missing"; id: string };
export type SearchResult = { hits: Entry[]; unavailable: string[] };
export type Verification = { ok: true } | { ok: false; problem: string };

function hash(text: string) {
  return createHash("sha256").update(text).digest("hex");
}

function validProvenance(value: unknown): value is Provenance {
  if (value === undefined) return true;
  const item = value as Record<string, unknown> | null;
  if (!item || typeof item !== "object" || Array.isArray(item)) return false;
  const fields = ["basis", "session", "entry", "recorded", "quote", "tool", "topic", "run"];
  if (Object.keys(item).some(key => !fields.includes(key))) return false;
  return fields.every(key => item[key] === undefined ||
    (typeof item[key] === "string" && (item[key] as string).length <= 2000 && (key !== "recorded" || validDate(item[key]))));
}

function validate(input: Input) {
  if (!kinds.includes(input.kind) || !input.scope.trim() || !input.text.trim() ||
      !/^\d{4}-\d{2}-\d{2}$/.test(input.date) ||
      new Date(input.date).toISOString().slice(0, 10) !== input.date ||
      !validProvenance(input.provenance)) throw Error("Invalid memory");
}

function valueHash(text: string) {
  return hash(normalizeText(text));
}

function parseProvenance(raw: unknown): Provenance | undefined {
  if (typeof raw !== "string" || !raw) return undefined;
  const parsed = parseJson<unknown>(raw);
  return validProvenance(parsed) ? parsed : undefined;
}

function serializeExclusion(item: Exclusion): string | null {
  return item.tombstone ? JSON.stringify(item.tombstone) : null;
}

function parseExclusion(row: { id: string; version: number; data?: string | null }): Exclusion {
  const parsed = row.data ? parseJson<unknown>(row.data) : undefined;
  const tombstone = validTombstone(parsed) ? parsed : undefined;
  return { id: row.id, version: row.version, ...(tombstone ? { tombstone } : {}) };
}

function validTombstone(value: unknown): value is Tombstone {
  const item = value as Record<string, unknown> | null;
  if (!item || typeof item !== "object" || Array.isArray(item)) return false;
  if (item.kind === "value") return typeof item.valueHash === "string" && /^[0-9a-f]{64}$/.test(item.valueHash) && Object.keys(item).length === 2;
  if (item.kind === "source") return typeof item.session === "string" && item.session.length > 0 && item.session.length <= 200 &&
    typeof item.entry === "string" && item.entry.length > 0 && item.entry.length <= 200 && Object.keys(item).length === 3;
  if (item.kind === "topic") return typeof item.scope === "string" && item.scope.length > 0 && item.scope.length <= 128 &&
    typeof item.topic === "string" && item.topic.length > 0 && item.topic.length <= 128 && Object.keys(item).length === 3;
  if (item.kind === "similar") return typeof item.scope === "string" && item.scope.length > 0 && item.scope.length <= 128 &&
    Array.isArray(item.tokens) && item.tokens.length > 0 && item.tokens.length <= 64 &&
    item.tokens.every(token => typeof token === "string" && /^[0-9a-f]{64}$/.test(token)) && Object.keys(item).length === 3;
  return false;
}

function piPath(path: string) {
  return resolve(path).split("/").includes(".pi");
}

function read(path: string) {
  if (piPath(path)) throw Error("Unavailable source");
  const stat = lstatSync(path);
  if (realpathSync(path) !== path || piPath(realpathSync(path)) || !stat.isFile() || stat.nlink !== 1 || stat.size > 1048576) {
    throw Error("Unavailable source");
  }
  return readFileSync(path, "utf8");
}

function stateDigest(value: Omit<MemoryState, "digest">) {
  const records = [...value.records].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const excluded = [...value.excluded].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return hash(JSON.stringify({ schema: value.schema, kind: value.kind, generation: value.generation, records, excluded }));
}

function validDate(date: unknown): date is string {
  return typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    new Date(date).toISOString().slice(0, 10) === date;
}

function validExclusion(value: unknown): value is Exclusion {
  const item = value as Partial<Exclusion> | null;
  return !!item && typeof item.id === "string" && item.id.length > 0 && item.id.length <= 200 &&
    Number.isInteger(item.version) && (item.version as number) > 0 &&
    (item.tombstone === undefined || validTombstone(item.tombstone));
}

function validVersionRow(value: unknown): value is VersionRow {
  const item = value as Partial<VersionRow> | null;
  return !!item && typeof item.id === "string" && item.id.length > 0 &&
    Number.isInteger(item.version) && (item.version as number) > 0 && typeof item.revision === "string";
}

function validEntry(value: unknown): value is Entry {
  const item = value as Partial<Entry> | null;
  try {
    if (!item || typeof item.id !== "string" || !item.id || !Number.isInteger(item.version) ||
        (item.version as number) < 1 || !kinds.includes(item.kind as Input["kind"]) ||
        typeof item.scope !== "string" || !item.scope.trim() || typeof item.text !== "string" || !item.text.trim() ||
        Buffer.byteLength(item.text) > 1048576 || !validDate(item.date) ||
        typeof item.source !== "string" || typeof item.originRevision !== "string" ||
        typeof item.revision !== "string" || hash(item.text!) !== item.revision ||
        !validProvenance(item.provenance)) return false;
    validate(item as Input);
    return true;
  } catch { return false; }
}

function validState(value: unknown): value is MemoryState {
  const item = value as Partial<MemoryState> | null;
  if (!item || item.schema !== 2 || item.kind !== "memory-state" ||
      !Number.isInteger(item.generation) || (item.generation as number) < 0 ||
      !Array.isArray(item.records) || !item.records.every(validVersionRow) ||
      !Array.isArray(item.excluded) || !item.excluded.every(validExclusion) ||
      typeof item.digest !== "string") return false;
  return stateDigest({
    schema: item.schema, kind: item.kind, generation: item.generation!,
    records: item.records!, excluded: item.excluded!,
  }) === item.digest;
}

function validSnapshot(value: unknown): value is Snapshot {
  const item = value as Partial<Snapshot> | null;
  return !!item && item.schema === 2 && item.kind === "memory-backup" &&
    Number.isInteger(item.generation) && (item.generation as number) >= 0 &&
    Array.isArray(item.records) && item.records.every(validEntry) &&
    Array.isArray(item.excluded) && item.excluded.every(validExclusion) &&
    Array.isArray(item.omitted) && item.omitted.every(omitted => {
      const row = omitted as Partial<Omitted> | null;
      return !!row && typeof row.id === "string" && !!row.id &&
        kinds.includes(row.kind as Input["kind"]) && typeof row.scope === "string" && !!row.scope.trim() &&
        validDate(row.date) && typeof row.source === "string" && !!row.source &&
        Number.isInteger(row.version) && (row.version as number) > 0 && typeof row.revision === "string" &&
        validProvenance(row.provenance);
    });
}

function parseJson<T>(text: string): T | undefined {
  try { return JSON.parse(text) as T; } catch { return undefined; }
}

function termHash(term: string) {
  return hash("term:" + term);
}

function matchesExactTombstone(list: readonly Exclusion[], check: { value?: string; session?: string; entry?: string }) {
  for (const item of list) {
    const tomb = item.tombstone;
    if (!tomb) continue;
    if (tomb.kind === "value" && check.value !== undefined && tomb.valueHash === valueHash(check.value)) return "withdrawn value";
    if (tomb.kind === "source" && check.session !== undefined && check.entry !== undefined &&
        tomb.session === check.session && tomb.entry === check.entry) return "withdrawn source";
  }
  return undefined;
}

function matchesPossibleTombstone(list: readonly Exclusion[], check: { scope?: string; text?: string; topics?: readonly string[] }) {
  const terms = check.text !== undefined ? contentTerms(check.text) : [];
  const hashes = new Set(terms.map(termHash));
  for (const item of list) {
    const tomb = item.tombstone;
    if (!tomb) continue;
    if (tomb.kind === "topic" && check.scope !== undefined && tomb.scope === check.scope &&
        check.topics?.includes(tomb.topic)) return "withdrawn topic";
    if (tomb.kind === "similar" && check.scope !== undefined && tomb.scope === check.scope && terms.length > 0) {
      let shared = 0;
      for (const token of tomb.tokens) if (hashes.has(token)) shared++;
      if (shared >= 2 && shared / Math.min(terms.length, tomb.tokens.length) >= 0.5) return "withdrawn value";
      if (shared >= 1 && terms.length <= 2 && shared / terms.length >= 0.5) return "withdrawn value";
    }
  }
  return undefined;
}

const LANGUAGE_NAMES: Record<string, string> = {
  en: "english", zh: "chinese", fr: "french", de: "german", es: "spanish", ja: "japanese",
  ko: "korean", ru: "russian", it: "italian", pt: "portuguese",
};

function preferenceTopicKeys(text: string): string[] {
  const value = normalizeText(text);
  const keys: string[] = [];
  const replyContext = /(?:answer|answers|repl|reply|replies|respond|response|summary|summaries|总结|摘要|回答|回复|报告|说明)/u.test(value);
  if (!replyContext) return keys;
  if (/concise|brief|short|one-?line|single-?line|bullet|简短|简洁|简明|精炼/u.test(value)) keys.push("length:concise");
  if (/long|detailed|verbose|lengthy|elaborate|comprehensive|thorough|详细|冗长|全面/u.test(value)) keys.push("length:detailed");
  if (/english|英文|英语/u.test(value)) keys.push("language:en");
  if (/chinese|中文|汉语|普通话/u.test(value)) keys.push("language:zh");
  if (/french|法语|法文/u.test(value)) keys.push("language:fr");
  if (/german|德语/u.test(value)) keys.push("language:de");
  if (/spanish|西班牙语/u.test(value)) keys.push("language:es");
  if (/japanese|日语/u.test(value)) keys.push("language:ja");
  if (/korean|韩语/u.test(value)) keys.push("language:ko");
  if (/russian|俄语/u.test(value)) keys.push("language:ru");
  if (/italian|意大利语/u.test(value)) keys.push("language:it");
  if (/portuguese|葡萄牙语/u.test(value)) keys.push("language:pt");
  return [...new Set(keys)];
}

function preferenceTopicNames(text: string): string[] {
  return preferenceTopicKeys(text).map(key => {
    const [family, value] = key.split(":");
    return family === "length" ? value! : LANGUAGE_NAMES[value!]!;
  });
}

function preferenceTopicName(text: string) {
  return preferenceTopicNames(text)[0];
}

function similarText(a: string, b: string) {
  const left = normalizeText(a), right = normalizeText(b);
  if (left === right) return true;
  if (left.length >= 4 && right.length >= 4 && (left.includes(right) || right.includes(left))) return true;
  const x = new Set(contentTerms(a)), y = new Set(contentTerms(b));
  if (x.size === 0 || y.size === 0) return false;
  let shared = 0;
  for (const token of x) if (y.has(token)) shared++;
  return shared >= 2 || shared / Math.min(x.size, y.size) >= 0.6;
}

type Statement = { kind: string; scope: string; date: string; text: string };

function relationToRecord(candidate: Statement, record: Statement): "duplicate" | "conflict" | undefined {
  if (candidate.scope !== record.scope || candidate.kind !== record.kind) return undefined;
  const a = normalizeText(candidate.text), b = normalizeText(record.text);
  if (candidate.kind === "event") {
    if (candidate.date !== record.date) return undefined;
    if (a === b) return "duplicate";
    return similarText(candidate.text, record.text) ? "conflict" : undefined;
  }
  if (a === b) return "duplicate";
  if (candidate.kind === "preference") {
    const candidateKeys = preferenceTopicKeys(candidate.text);
    const recordKeys = preferenceTopicKeys(record.text);
    for (const left of candidateKeys) for (const right of recordKeys) {
      if (left.split(":")[0] === right.split(":")[0] && left !== right) return "conflict";
    }
    if (candidateKeys.some(key => recordKeys.includes(key))) return "duplicate";
  }
  return similarText(candidate.text, record.text) ? "conflict" : undefined;
}

function safeExistingText(text: string) {
  const redacted = redactSecrets(text);
  return redacted.hidden ? "[withheld]" : redacted.text;
}

function recordIdFor(session: string, sourceEntry: string, kind: string, scope: string, date: string, normalized: string) {
  return hash(JSON.stringify(["review", session, sourceEntry, kind, scope, kind === "event" ? date : "", normalized]));
}

function candidateIdFor(kind: string, scope: string, date: string, normalized: string) {
  return hash(JSON.stringify(["candidate", scope, kind, kind === "event" ? date : "", normalized]));
}

function usageValue(value: unknown, max = 10_000_000) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.min(Math.floor(n), max) : 0;
}

export async function openMemory(directory: string, openNodeSqliteDatabase: (path: string) => Promise<Database>) {
  const root = resolve(directory);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  if (realpathSync(root) !== root || piPath(root) || (lstatSync(root).mode & 0o077)) {
    throw Error("Use a private memory directory");
  }
  const path = join(root, "memory.sqlite");
  const statePath = join(root, "memory.state.json");
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    const stat = lstatSync(path + suffix, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1 || realpathSync(path + suffix) !== path + suffix)) {
      throw Error("Unsafe database path");
    }
  }
  const db = await openNodeSqliteDatabase(path);
  chmodSync(path, 0o600);
  await db.exec(`
    CREATE TABLE IF NOT EXISTS records(
      id TEXT PRIMARY KEY, version INTEGER, kind TEXT, scope TEXT, date TEXT,
      source TEXT, originRevision TEXT, revision TEXT, body TEXT, file TEXT, linked INTEGER
    );
    CREATE TABLE IF NOT EXISTS excluded(id TEXT PRIMARY KEY, version INTEGER);
    CREATE TABLE IF NOT EXISTS versions(id TEXT PRIMARY KEY, version INTEGER, revision TEXT);
    CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS reviewed_turns(session TEXT, entry TEXT, at INTEGER, run TEXT, PRIMARY KEY(session, entry));
    CREATE TABLE IF NOT EXISTS review_runs(
      id TEXT PRIMARY KEY, started INTEGER, finished INTEGER, status TEXT, provider TEXT, model TEXT,
      turns INTEGER, input INTEGER, output INTEGER, cacheRead INTEGER, cacheWrite INTEGER, duration INTEGER,
      saved INTEGER, pending INTEGER, rejected INTEGER, duplicates INTEGER, error TEXT, policy TEXT, evidence TEXT,
      session TEXT, scopes TEXT, save TEXT, owner TEXT
    );
    CREATE TABLE IF NOT EXISTS candidates(
      id TEXT PRIMARY KEY, run TEXT, created INTEGER, kind TEXT, scope TEXT, date TEXT, text TEXT,
      quote TEXT, basis TEXT, sourceSession TEXT, sourceEntry TEXT, status TEXT, reason TEXT,
      recordId TEXT, existing TEXT, provenance TEXT
    );
  `);
  const recordColumns = await db.all<{ name: string }>("PRAGMA table_info(records)");
  if (!recordColumns.some(column => column.name === "provenance")) {
    await db.exec("ALTER TABLE records ADD COLUMN provenance TEXT");
  }
  const exclusionColumns = await db.all<{ name: string }>("PRAGMA table_info(excluded)");
  if (!exclusionColumns.some(column => column.name === "data")) {
    await db.exec("ALTER TABLE excluded ADD COLUMN data TEXT");
  }
  const runColumns = await db.all<{ name: string }>("PRAGMA table_info(review_runs)");
  if (!runColumns.some(column => column.name === "owner")) {
    await db.exec("ALTER TABLE review_runs ADD COLUMN owner TEXT");
  }

  async function meta(tx: SqliteExecutor, key: string) {
    return (await tx.get<{ value: string }>("SELECT value FROM meta WHERE key=?", key))?.value;
  }
  async function setMeta(tx: SqliteExecutor, key: string, value: string) {
    await tx.run("INSERT INTO meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", key, value);
  }
  async function generation(tx: SqliteExecutor) {
    return Number(await meta(tx, "generation") ?? "0");
  }
  async function bumpGeneration(tx: SqliteExecutor) {
    const next = (await generation(tx)) + 1;
    await setMeta(tx, "generation", String(next));
    return next;
  }
  async function setVersion(tx: SqliteExecutor, id: string, version: number, revision: string) {
    await tx.run(
      "INSERT INTO versions VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET version=excluded.version, revision=excluded.revision",
      id, version, revision);
  }

  function readStateFile(): MemoryState | undefined {
    try {
      const stat = lstatSync(statePath, { throwIfNoEntry: false });
      if (!stat) return undefined;
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1048576 || realpathSync(statePath) !== statePath) return undefined;
      const value = parseJson<unknown>(readFileSync(statePath, "utf8"));
      return validState(value) ? value : undefined;
    } catch { return undefined; }
  }

  async function exclusions(tx: SqliteExecutor): Promise<Exclusion[]> {
    const rows = await tx.all<{ id: string; version: number; data: string | null }>("SELECT id,version,data FROM excluded ORDER BY id");
    return rows.map(parseExclusion);
  }

  function stateRows(tx: SqliteExecutor, gen: number) {
    return Promise.all([
      tx.all<VersionRow>("SELECT id,version,revision FROM versions ORDER BY id"),
      exclusions(tx),
    ]).then(([records, excluded]) => {
      const body = { schema: 2 as const, kind: "memory-state" as const, generation: gen, records, excluded };
      return { ...body, digest: stateDigest(body) } satisfies MemoryState;
    });
  }

  function writeStateFile(state: MemoryState) {
    const existing = readStateFile();
    if (existing && existing.generation > state.generation) return;
    if (existing && existing.digest === state.digest) return;
    const temp = join(root, ".memory-state-" + randomUUID() + ".tmp");
    writeFileSync(temp, JSON.stringify(state) + "\n", { mode: 0o600, flag: "wx", flush: true });
    renameSync(temp, statePath);
  }

  async function syncState() {
    const state = await db.transaction(async tx => {
      if (await meta(tx, "blocked")) return undefined;
      return await stateRows(tx, await generation(tx));
    });
    if (state) writeStateFile(state);
  }

  async function readStateChecked() {
    const stored = readStateFile();
    const current = await db.transaction(async tx => {
      const state = await stateRows(tx, await generation(tx));
      const rows = await tx.all<{ id: string; version: number; revision: string }>("SELECT id,version,revision FROM records ORDER BY id");
      const versions = new Map(state.records.map(row => [row.id, row]));
      const excluded = new Set(state.excluded.map(row => row.id));
      let mismatch: string | undefined;
      for (const row of rows) {
        if (excluded.has(row.id)) { mismatch = "A withdrawn record is still present in the memory index."; break; }
        const known = versions.get(row.id);
        if (!known || known.version !== row.version || known.revision !== row.revision) {
          mismatch = "Memory records and the trusted state file disagree. Review the records in Memory.";
          break;
        }
      }
      return { blocked: await meta(tx, "blocked"), state, mismatch };
    });
    return { stored, current };
  }

  async function verify(): Promise<Verification> {
    const { stored, current } = await readStateChecked();
    if (current.blocked) return { ok: false, problem: current.blocked };
    if (current.mismatch) return { ok: false, problem: current.mismatch };
    if (!stored) return { ok: false, problem: "The trusted memory state file is missing or unreadable." };
    if (stored.digest !== current.state.digest) {
      return { ok: false, problem: "Memory records and the trusted state file disagree. Review the records in Memory." };
    }
    return { ok: true };
  }

  async function current(tx: SqliteExecutor, row: Row, onChange?: () => void): Promise<Entry> {
    const { body, file, linked, provenance, ...entry } = row;
    const text = file ? read(file) : body!;
    const revision = hash(text);
    const parsed = parseProvenance(provenance);
    if (revision !== entry.revision) {
      entry.version++;
      entry.revision = revision;
      await tx.run("UPDATE records SET revision=?,version=? WHERE id=?", revision, entry.version, entry.id);
      await setVersion(tx, entry.id, entry.version, revision);
      await bumpGeneration(tx);
      onChange?.();
    }
    return { ...entry, text, ...(parsed ? { provenance: parsed } : {}) };
  }

  async function insert(tx: SqliteExecutor, entry: Entry, link = false, skipValueTombstone = false) {
    validate(entry);
    const { id, version, kind, scope, date, source, originRevision, text } = entry;
    if (Buffer.byteLength(text) > 1048576 || hash(text) !== entry.revision ||
        await tx.get("SELECT id FROM excluded WHERE id=?", id)) throw Error("Invalid or withdrawn memory");
    if (!skipValueTombstone && await tombstoned(tx, { value: text })) throw Error("Invalid or withdrawn memory");
    let file: string | null = null;
    if (link) file = source;
    else if (kind === "preference" || kind === "note" || kind === "plan" || kind === "lesson") {
      // A new file prevents a competing editor's changes from being overwritten.
      file = join(root, randomUUID() + ".md");
      writeFileSync(file, text, { mode: 0o600, flag: "wx", flush: true });
    }
    await tx.run("INSERT INTO records(id,version,kind,scope,date,source,originRevision,revision,body,file,linked,provenance) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
      id, version, kind, scope, date, source, originRevision, entry.revision, file ? null : text, file, Number(link),
      entry.provenance ? JSON.stringify(entry.provenance) : null);
    await setVersion(tx, id, version, entry.revision);
    return entry;
  }

  async function addTombstone(tx: SqliteExecutor, tombstone: Tombstone) {
    const id = "tombstone:" + hash(JSON.stringify(tombstone));
    await tx.run("INSERT INTO excluded(id,version,data) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET version=max(version,excluded.version)",
      id, 1, JSON.stringify(tombstone));
  }

  async function tombstoned(tx: SqliteExecutor, check: { value?: string }) {
    for (const item of await exclusions(tx)) {
      const tomb = item.tombstone;
      if (tomb?.kind === "value" && check.value !== undefined && tomb.valueHash === valueHash(check.value)) return "withdrawn value";
    }
    return undefined;
  }

  async function tombstoneRecord(tx: SqliteExecutor, entry: Entry) {
    await addTombstone(tx, { kind: "value", valueHash: valueHash(entry.text) });
    if (entry.provenance?.session && entry.provenance.entry) {
      await addTombstone(tx, { kind: "source", session: entry.provenance.session, entry: entry.provenance.entry });
    }
    if (entry.provenance?.topic) {
      await addTombstone(tx, { kind: "topic", scope: entry.scope, topic: entry.provenance.topic });
    }
    const tokens = [...new Set(contentTerms(entry.text).map(termHash))].sort();
    if (tokens.length > 0) {
      await addTombstone(tx, { kind: "similar", scope: entry.scope, tokens });
    }
  }

  async function readReviewTargets(tx: SqliteExecutor, targets: readonly RecordReference[], scope: string, kind: string) {
    const records: Entry[] = [];
    for (const target of targets) {
      const row = await tx.get<Row>("SELECT * FROM records WHERE id=? AND scope=? AND kind=?", target.id, scope, kind);
      if (!row) throw Error("Memory changed; refresh candidates and review again.");
      let entry: Entry;
      try { entry = await current(tx, row); }
      catch { throw Error("Source unavailable; refresh candidates and review again."); }
      if (entry.version !== target.version || entry.revision !== target.revision) {
        throw Error("Memory changed; refresh candidates and review again.");
      }
      records.push(entry);
    }
    return records;
  }


  async function migrate() {
    await db.transaction(async tx => {
      const schema = Number(await meta(tx, "schema") ?? "1");
      if (schema >= 2) return;
      for (const row of await tx.all<Row>("SELECT * FROM records")) {
        await setVersion(tx, row.id, row.version, row.revision);
      }
      const records = await tx.get<{ count: number }>("SELECT COUNT(*) AS count FROM records");
      const excluded = await tx.get<{ count: number }>("SELECT COUNT(*) AS count FROM excluded");
      if (await meta(tx, "generation") === undefined) {
        await setMeta(tx, "generation", String((records?.count ?? 0) + (excluded?.count ?? 0) > 0 ? 1 : 0));
      }
      await setMeta(tx, "schema", "2");
    });
    await syncState();
  }
  await migrate();

  function clearReviewTx(tx: SqliteExecutor) {
    return Promise.all([
      tx.run("DELETE FROM reviewed_turns"),
      tx.run("DELETE FROM review_runs"),
      tx.run("DELETE FROM candidates"),
      tx.run("DELETE FROM meta WHERE key LIKE 'review-%'"),
    ]);
  }

  function candidateFromRow(row: Record<string, unknown>): ReviewCandidateRow {
    const existing = row.existing ? parseJson<ReviewCandidateRow["existing"] | ReviewCandidateRow["targets"]>(String(row.existing)) : undefined;
    const provenance = parseProvenance(row.provenance);
    return {
      id: String(row.id), createdAt: Number(row.created), kind: String(row.kind) as ReviewCandidateRow["kind"],
      scope: String(row.scope), date: String(row.date), text: String(row.text), quote: String(row.quote),
      basis: String(row.basis), sourceSession: String(row.sourceSession), sourceEntry: String(row.sourceEntry),
      status: String(row.status) as ReviewCandidateRow["status"],
      ...(row.reason ? { reason: String(row.reason) } : {}),
      ...(row.recordId ? { recordId: String(row.recordId) } : {}),
      ...(Array.isArray(existing) ? { targets: existing } : existing ? { existing } : {}),
      ...(provenance ? { provenance } : {}),
    };
  }

  function runFromRow(row: Record<string, unknown>): ReviewRunRow {
    return {
      id: String(row.id), started: Number(row.started),
      ...(row.finished !== null && row.finished !== undefined ? { finished: Number(row.finished) } : {}),
      status: String(row.status) as ReviewRunRow["status"], provider: String(row.provider), model: String(row.model),
      turns: Number(row.turns), input: Number(row.input), output: Number(row.output),
      cacheRead: Number(row.cacheRead), cacheWrite: Number(row.cacheWrite), duration: Number(row.duration),
      saved: Number(row.saved), pending: Number(row.pending), rejected: Number(row.rejected), duplicates: Number(row.duplicates),
      ...(row.error ? { error: String(row.error) } : {}),
    };
  }

  async function reviewManualValue(tx: SqliteExecutor) {
    const raw = await meta(tx, "review-manual");
    if (!raw) return undefined;
    const parsed = parseJson<unknown>(raw);
    if (typeof parsed === "number" && Number.isSafeInteger(parsed) && parsed > 0) return { at: parsed };
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const item = parsed as Record<string, unknown>;
      if (Number.isSafeInteger(item.at) && (item.at as number) > 0 &&
          (item.session === undefined || (typeof item.session === "string" && item.session.length > 0 && item.session.length <= 128))) {
        return { at: item.at as number, ...(item.session !== undefined ? { session: item.session as string } : {}) };
      }
    }
    return undefined;
  }

  function manualForSession(manual: { at: number; session?: string } | undefined, session: string) {
    return manual && (manual.session === undefined || manual.session === session) ? manual : undefined;
  }

  async function reviewCoolingDown(tx: SqliteExecutor, session: string, policyDigest: string, now: number, cooldownMs: number) {
    const latest = await tx.get<{ status: string; error: string | null }>(
      "SELECT status,error FROM review_runs WHERE session=? AND policy=? AND finished>? AND status IN ('completed','failed','timeout') ORDER BY finished DESC,started DESC LIMIT 1",
      session, policyDigest, now - cooldownMs,
    );
    return !!latest && latest.status !== "completed" && latest.error !== "lease_expired";
  }

  function activeExisting(rows: Row[]) {
    return rows.flatMap(row => {
      if (row.kind === "inference") return [];
      let textValue = row.body ?? "";
      if (row.file) {
        try { textValue = read(row.file); } catch { return []; }
      }
      return [{ id: row.id, version: row.version, revision: row.revision, kind: row.kind, scope: row.scope, date: row.date,
        text: textValue, targetCurrent: hash(textValue) === row.revision }];
    });
  }

  async function reviewRows(tx: SqliteExecutor, scopes: readonly string[]) {
    const raw = await tx.all<Row>("SELECT * FROM records WHERE scope IN (SELECT value FROM json_each(?)) ORDER BY date DESC,id", JSON.stringify([...scopes]));
    return activeExisting(raw);
  }

  const store = {
    close: () => db.close(),
    verify,
    async policy(value?: string) {
      if (value !== undefined) await setMeta(db, "owner-policy", value);
      return meta(db, "owner-policy");
    },
    async state(): Promise<MemoryState> {
      const stored = readStateFile();
      if (!stored) throw Error("Memory state requires review");
      const check = await verify();
      if (!check.ok) throw Error(check.problem);
      return stored;
    },
    async learn(input: Input, topic: string, source: string, expected: string, allowed: () => boolean, provenance?: Provenance) {
      const id = hash(JSON.stringify(["preference", input.scope, topic]));
      const normalized = normalizeText(input.text);
      const candidateId = candidateIdFor("preference", input.scope, input.date, normalized);
      const outcome = await db.transaction(async tx => {
        if (!allowed()) return false;
        const raw = await meta(tx, "owner-policy");
        if (!raw || raw !== expected) return false;
        const policy = parsePolicy(raw, true);
        const learning = policy?.learning;
        if (!policy || !learning || !policy.providers.includes(learning.provider)) return false;
        if (learning.save !== "auto" && learning.save !== "review") return false;
        if (!learning.scopes.includes(input.scope)) return false;
        try { validate(input); } catch { return false; }
        const session = provenance?.session ?? "";
        const entry = provenance?.entry ?? "";
        const excluded = await exclusions(tx);
        if (excluded.some(item => item.id === id) ||
            matchesExactTombstone(excluded, { value: input.text }) ||
            (session && entry && matchesExactTombstone(excluded, { session, entry }))) return "rejected";
        const possibleForgotten = !!matchesPossibleTombstone(excluded, { scope: input.scope, text: input.text, topics: [topic] });
        if (await tx.get("SELECT id FROM versions WHERE id=?", id)) return "duplicate";
        const knownCandidate = await tx.get<{ status: string }>("SELECT status FROM candidates WHERE id=?", candidateId);
        if (knownCandidate) {
          if (knownCandidate.status === "pending") return "pending";
          if (knownCandidate.status === "saved") return "duplicate";
          return "rejected";
        }
        const records = await tx.all<Row>("SELECT * FROM records WHERE scope=? AND kind='preference'", input.scope);
        let conflictSnapshot: { id: string; version: number; revision: string; kind: string; scope: string; date: string; text: string } | undefined;
        for (const row of records) {
          if (!String(row.source).startsWith("conversation:")) return "duplicate";
          let liveText: string;
          try {
            if (row.file) liveText = read(row.file);
            else liveText = row.body ?? "";
          } catch { continue; }
          if (row.revision === hash(input.text) || parseProvenance(row.provenance)?.topic === topic) return "duplicate";
          const relation = relationToRecord(
            { kind: "preference", scope: input.scope, date: input.date, text: input.text },
            { kind: row.kind, scope: row.scope, date: row.date, text: liveText },
          );
          if (relation === "duplicate") return "duplicate";
          if (relation === "conflict" && !conflictSnapshot) {
            conflictSnapshot = { id: row.id, version: row.version, revision: row.revision, kind: row.kind, scope: row.scope, date: row.date, text: safeExistingText(liveText) };
          }
        }
        const recordProvenance: Provenance = {
          ...(provenance ?? {}), basis: "preference", topic,
          quote: provenance?.quote ?? input.text, recorded: input.date,
        };
        const reason = conflictSnapshot ? "conflict" : possibleForgotten ? "possibly_forgotten" : learning.save === "review" ? "review_only" : undefined;
        if (reason) {
          await tx.run("INSERT INTO candidates(id,run,created,kind,scope,date,text,quote,basis,sourceSession,sourceEntry,status,reason,recordId,existing,provenance) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            candidateId, null, Date.now(), "preference", input.scope, input.date, input.text, input.text, "owner_statement",
            session, entry, "pending", reason, null, conflictSnapshot ? JSON.stringify(conflictSnapshot) : null, JSON.stringify(recordProvenance));
          return "pending";
        }
        const revision = hash(input.text);
        await insert(tx, { ...input, provenance: recordProvenance, id, source, version: 1, revision, originRevision: revision });
        await bumpGeneration(tx);
        await tx.run("INSERT INTO candidates(id,run,created,kind,scope,date,text,quote,basis,sourceSession,sourceEntry,status,reason,recordId,existing,provenance) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          candidateId, null, Date.now(), "preference", input.scope, input.date, input.text, input.text, "owner_statement",
          session, entry, "saved", "auto", id, null, JSON.stringify(recordProvenance));
        if (!allowed()) throw Error("Learning permission changed");
        return "saved";
      });
      if (outcome === "saved") await syncState();
      return outcome;
    },
    async remember(input: Input) {
      const entry = await db.transaction(async tx => {
        const now = new Date().toISOString().slice(0, 10);
        const result = await insert(tx, { ...input, provenance: { basis: "owner", recorded: now, ...(input.provenance ?? {}) },
          id: randomUUID(), version: 1, source: "owner", originRevision: hash(input.text), revision: hash(input.text) }, false, true);
        await bumpGeneration(tx);
        return result;
      });
      await syncState();
      return entry;
    },
    async fromFile(input: Omit<Input, "text">, filename: string, mode: "link" | "import") {
      const result = await db.transaction(async tx => {
        const source = resolve(filename);
        if (piPath(source)) throw Error("Choose a source outside .pi");
        if (await tx.get("SELECT id FROM records WHERE source=?", source)) throw Error("Source already in memory");
        const text = read(source);
        const now = new Date().toISOString().slice(0, 10);
        const entry = await insert(tx, { ...input, provenance: { basis: "owner", recorded: now, ...(input.provenance ?? {}) },
          text, id: randomUUID(), version: 1, source, originRevision: hash(text), revision: hash(text) }, mode === "link", true);
        await bumpGeneration(tx);
        return entry;
      });
      await syncState();
      return result;
    },
    async list(): Promise<Entry[]> {
      let dirty = false;
      const entries = await db.transaction(async tx => {
        const result: Entry[] = [];
        for (const row of await tx.all<Row>("SELECT * FROM records ORDER BY date DESC,id")) {
          try { result.push(await current(tx, row, () => { dirty = true; })); }
          catch (error) {
            if (!row.linked) throw error;
            const { file, body, linked, provenance, ...entry } = row;
            const parsed = parseProvenance(provenance);
            result.push({ ...entry, text: "", unavailable: true, ...(parsed ? { provenance: parsed } : {}) });
          }
        }
        return result;
      });
      if (dirty) await syncState();
      return entries;
    },
    async catalog(scope: string | string[]) {
      return db.all<Pick<Entry, "id" | "kind" | "date" | "scope" | "source" | "version" | "revision">>(
        "SELECT id,kind,date,scope,source,version,revision FROM records WHERE scope IN (SELECT value FROM json_each(?)) AND kind<>'inference' ORDER BY date DESC,id", JSON.stringify([scope].flat()));
    },
    async coreEntries(scope: string | string[], ids: readonly string[]) {
      const result = await db.transaction(async tx => {
        const rows = await tx.all<Row>(
          "SELECT * FROM records WHERE scope IN (SELECT value FROM json_each(?)) AND id IN (SELECT value FROM json_each(?)) AND kind<>'inference'",
          JSON.stringify([scope].flat()), JSON.stringify(ids),
        );
        const entries = new Map<string, Entry>();
        let dirty = false;
        for (const row of rows) {
          try { entries.set(row.id, await current(tx, row, () => { dirty = true; })); }
          catch (error) { if (!row.linked) throw error; }
        }
        return { entries, dirty };
      });
      if (result.dirty) await syncState();
      return result.entries;
    },
    async entry(scope: string | string[], id: string): Promise<EntryLookup> {
      let dirty = false;
      const result = await db.transaction(async tx => {
        const row = await tx.get<Row>("SELECT * FROM records WHERE scope IN (SELECT value FROM json_each(?)) AND id=?", JSON.stringify([scope].flat()), id);
        if (!row || row.kind === "inference") return { status: "empty" } as const;
        try { return { status: "ok", entry: await current(tx, row, () => { dirty = true; }) } as const; }
        catch (error) {
          if (!row.linked) throw error;
          return { status: "missing", id: row.id } as const;
        }
      });
      if (dirty) await syncState();
      return result;
    },
    async byId(scope: string, id: string) {
      const found = await store.entry(scope, id);
      return found.status === "ok" ? found.entry : undefined;
    },
    async history(scope: string | string[], id: string) {
      return db.transaction(async tx => {
        const row = await tx.get<Row>(
          "SELECT * FROM records WHERE id=? AND scope IN (SELECT value FROM json_each(?)) AND kind<>'inference'",
          id, JSON.stringify([scope].flat()),
        );
        if (!row || row.linked) return undefined;
        const source = parseProvenance(row.provenance);
        if (!source?.session || !source.entry || !source.quote ||
            !["owner_statement", "user_confirmation", "preference"].includes(source.basis ?? "") ||
            looksSecret(source.quote) || looksInjection(source.quote) ||
            row.source !== `conversation:${source.session}:${source.entry}`) return undefined;
        if (matchesExactTombstone(await exclusions(tx), { session: source.session, entry: source.entry })) return undefined;
        return { id: row.id, date: source.recorded ?? row.date, kind: row.kind, source: row.source, quote: source.quote, version: row.version };
      });
    },
    async read(scope: string, reference: Pick<Entry, "id" | "version" | "revision">) {
      const found = await store.entry(scope, reference.id);
      if (found.status !== "ok") return undefined;
      return found.entry.version === reference.version && found.entry.revision === reference.revision ? found.entry : undefined;
    },
    async search(scope: string | string[], terms: string[]): Promise<SearchResult> {
      let dirty = false;
      const result = await db.transaction(async tx => {
        const hits: { entry: Entry; score: number }[] = [];
        const unavailable: string[] = [];
        const queries = terms.slice(0, 4).map(t => t.trim().toLowerCase()).filter(Boolean);
        for (const row of await tx.all<Row>("SELECT * FROM records WHERE scope IN (SELECT value FROM json_each(?)) ORDER BY date DESC,id", JSON.stringify([scope].flat()))) {
          if (row.kind === "inference") continue;
          let entry: Entry;
          try { entry = await current(tx, row, () => { dirty = true; }); }
          catch (error) {
            if (!row.linked) throw error;
            unavailable.push(row.id);
            continue;
          }
          const body = entry.text.toLowerCase();
          const score = queries.reduce((sum, q) =>
            sum + (entry.id === q ? 100 : entry.date === q ? 10 : body.includes(q) ? 1 : 0), 0);
          if (score) hits.push({ entry, score });
        }
        return { hits: hits.sort((a, b) => b.score - a.score).slice(0, 3).map(hit => hit.entry), unavailable };
      });
      if (dirty) await syncState();
      return result;
    },
    async correct(expected: Entry, text: string) {
      const result = await db.transaction(async tx => {
        const row = await tx.get<Row>("SELECT * FROM records WHERE id=?", expected.id);
        if (!row) throw Error("Memory changed");
        let live: Entry;
        try { live = await current(tx, row); }
        catch (error) { if (row.linked) throw Error("Source unavailable"); throw error; }
        if (live.version !== expected.version || live.revision !== expected.revision) {
          throw Error("Memory changed");
        }
        await tx.run("DELETE FROM records WHERE id=?", live.id);
        await tombstoneRecord(tx, live);
        const entry = await insert(tx, { ...live, text, revision: hash(text), version: live.version + 1 }, false, true);
        await bumpGeneration(tx);
        return entry;
      });
      await syncState();
      return result;
    },
    async forget(expected: Entry) {
      const existing = (await store.list()).find(item => item.id === expected.id && item.version === expected.version && item.revision === expected.revision);
      await db.transaction(async tx => {
        if (!await tx.runCounted("DELETE FROM records WHERE id=? AND version=?", expected.id, expected.version)) {
          throw Error("Memory changed");
        }
        await tx.run("INSERT INTO excluded(id,version) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET version=max(version,excluded.version)",
          expected.id, expected.version + 1);
        if (existing) await tombstoneRecord(tx, existing);
        await bumpGeneration(tx);
      });
      await syncState();
    },
    async snapshot(): Promise<Snapshot> {
      let dirty = false;
      const snapshot = await db.transaction(async tx => {
        const records: Entry[] = [], omitted: Omitted[] = [];
        for (const row of await tx.all<Row>("SELECT * FROM records ORDER BY date DESC,id")) {
          if (row.linked) {
            const provenance = parseProvenance(row.provenance);
            omitted.push({ id: row.id, kind: row.kind, scope: row.scope, date: row.date, source: row.source,
              version: row.version, revision: row.revision, ...(provenance ? { provenance } : {}) });
          } else {
            const entry = await current(tx, row, () => { dirty = true; });
            records.push(entry);
          }
        }
        return { schema: 2 as const, kind: "memory-backup" as const, generation: await generation(tx),
          records, omitted, excluded: await exclusions(tx) };
      });
      if (dirty) await syncState();
      return snapshot;
    },
    /**
     * Restores only records that match an independently supplied trusted latest state. The backup itself is never
     * accepted as the latest state. With no independent state the restore is blocked for owner review.
     */
    async restore(snapshot: Snapshot, latest?: MemoryState): Promise<RestoreReport> {
      const block = async (reason: string): Promise<never> => {
        await db.transaction(tx => setMeta(tx, "blocked", reason));
        throw Error(reason);
      };
      if (!validSnapshot(snapshot)) return await block("Restore blocked: the backup file is not a supported memory backup.");
      let trusted = latest;
      if (trusted === undefined) {
        const stored = readStateFile();
        if (!stored) return await block("Restore blocked: no independently trusted latest memory state was provided or found. Review the records and provide a state exported after the latest correction or removal.");
        trusted = stored;
      }
      if (!validState(trusted)) {
        return await block("Restore blocked: the supplied latest memory state is not valid. Review the records and provide a state exported after the latest correction or removal.");
      }
      if (trusted.generation < snapshot.generation) {
        return await block("Restore blocked: the latest memory state is older than the backup. Review the records and provide a state exported after the latest change.");
      }
      const mergedExcluded = new Map<string, Exclusion>();
      for (const item of [...trusted.excluded, ...snapshot.excluded]) {
        const known = mergedExcluded.get(item.id);
        if (!known || item.version > known.version || (item.version === known.version && item.tombstone && !known.tombstone)) {
          mergedExcluded.set(item.id, item);
        }
      }
      const latestVersions = new Map(trusted.records.map(row => [row.id, row]));
      const report: RestoreReport = { restored: [], skipped: [], generation: Math.max(trusted.generation, snapshot.generation) };
      try {
        await db.transaction(async tx => {
          const used = await tx.get<{ count: number }>("SELECT COUNT(*) AS count FROM records");
          const known = await tx.get<{ count: number }>("SELECT COUNT(*) AS count FROM versions");
          const excluded = await tx.get<{ count: number }>("SELECT COUNT(*) AS count FROM excluded");
          if ((used?.count ?? 0) + (known?.count ?? 0) + (excluded?.count ?? 0) > 0) {
            throw Error("Restore requires an empty memory collection");
          }
          for (const item of mergedExcluded.values()) {
            await tx.run("INSERT INTO excluded(id,version,data) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET version=max(version,excluded.version), data=coalesce(excluded.data, excluded.data)",
              item.id, item.version, serializeExclusion(item));
          }
          for (const row of trusted.records) {
            await tx.run("INSERT INTO versions VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET version=excluded.version, revision=excluded.revision",
              row.id, row.version, row.revision);
          }
          const matches = (id: string, version: number, revision: string) => {
            if (mergedExcluded.has(id)) return false;
            const known = latestVersions.get(id);
            return !!known && known.version === version && known.revision === revision;
          };
          for (const entry of snapshot.records) {
            if (!matches(entry.id, entry.version, entry.revision)) {
              report.skipped.push({ id: entry.id, reason: mergedExcluded.has(entry.id) ? "withdrawn" : "superseded" });
              continue;
            }
            try {
              await insert(tx, entry, false, true);
              report.restored.push(entry.id);
            } catch (error) {
              report.skipped.push({ id: entry.id, reason: (error as Error).message });
            }
          }
          for (const item of snapshot.omitted) {
            if (!matches(item.id, item.version, item.revision) || !item.source.startsWith("/") || piPath(item.source)) {
              report.skipped.push({ id: item.id, reason: mergedExcluded.has(item.id) ? "withdrawn" : "superseded or unavailable source" });
              continue;
            }
            await tx.run("INSERT INTO records(id,version,kind,scope,date,source,originRevision,revision,body,file,linked,provenance) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
              item.id, item.version, item.kind, item.scope, item.date, item.source, "", item.revision, null, item.source, 1,
              item.provenance ? JSON.stringify(item.provenance) : null);
            await setVersion(tx, item.id, item.version, item.revision);
            report.restored.push(item.id);
          }
          await setMeta(tx, "generation", String(report.generation));
          await tx.run("DELETE FROM meta WHERE key='blocked'");
          await clearReviewTx(tx);
        });
      } catch (error) {
        if ((error as Error).message === "Restore requires an empty memory collection") throw error;
        return await block("Restore blocked: " + (error as Error).message);
      }
      await syncState();
      return report;
    },
    async reviewManual(value?: number | { at: number; session?: string } | null) {
      if (value === null) await db.run("DELETE FROM meta WHERE key='review-manual'");
      else if (value !== undefined) {
        const stored = typeof value === "number" ? value : JSON.stringify(value);
        await setMeta(db, "review-manual", String(stored));
      }
      const current = await reviewManualValue(db);
      return current?.at;
    },
    async reviewRunningSessions(): Promise<string[]> {
      const rows = await db.all<{ session: string }>("SELECT DISTINCT session FROM review_runs WHERE status='running'");
      return rows.map(row => String(row.session)).filter(Boolean);
    },
    async reviewStatus(): Promise<ReviewStatus> {
      return db.transaction(async tx => {
        const candidateRows = await tx.all<Record<string, unknown>>(
          "SELECT id,created,kind,scope,date,text,quote,basis,sourceSession,sourceEntry,status,reason,recordId,existing,provenance FROM candidates WHERE status='pending' ORDER BY created DESC,id LIMIT 20");
        const changes = await tx.all<Record<string, unknown>>(
          "SELECT candidates.*,records.revision AS liveRevision FROM candidates JOIN records ON records.id=candidates.recordId WHERE candidates.status='saved' AND candidates.run IS NOT NULL AND candidates.reason<>'duplicate' ORDER BY candidates.created DESC,candidates.id LIMIT 10");
        const runRows = await tx.all<Record<string, unknown>>("SELECT * FROM review_runs ORDER BY started DESC,id LIMIT 10");
        const totalRow = await tx.get<Record<string, unknown>>(
          "SELECT COUNT(*) AS runs, COALESCE(SUM(input),0) AS input, COALESCE(SUM(output),0) AS output, COALESCE(SUM(cacheRead),0) AS cacheRead, COALESCE(SUM(cacheWrite),0) AS cacheWrite, COALESCE(SUM(duration),0) AS duration, COALESCE(SUM(saved),0) AS saved, COALESCE(SUM(pending),0) AS pending, COALESCE(SUM(rejected),0) AS rejected, COALESCE(SUM(duplicates),0) AS duplicates FROM review_runs");
        const manual = await reviewManualValue(tx);
        const latest = runRows.find(row => row.status === "completed" || row.status === "failed" || row.status === "timeout");
        return {
          pendingCandidates: candidateRows.map(candidateFromRow),
          recentChanges: changes.filter(row => hash(String(row.text)) === row.liveRevision).map(candidateFromRow),
          recentRuns: runRows.map(runFromRow),
          totals: {
            runs: Number(totalRow?.runs ?? 0), input: Number(totalRow?.input ?? 0), output: Number(totalRow?.output ?? 0),
            cacheRead: Number(totalRow?.cacheRead ?? 0), cacheWrite: Number(totalRow?.cacheWrite ?? 0),
            duration: Number(totalRow?.duration ?? 0), saved: Number(totalRow?.saved ?? 0),
            pending: Number(totalRow?.pending ?? 0), rejected: Number(totalRow?.rejected ?? 0), duplicates: Number(totalRow?.duplicates ?? 0),
          },
          manualPending: manual !== undefined,
          ...(latest && latest.status !== "completed" && typeof latest.finished === "number" ? { failureAt: latest.finished } : {}),
        };
      });
    },
    async reviewOffer(input: { session: string; since: number; turns: unknown; batch: number; cooldownMs: number; leaseMs: number; now: number }) {
      return db.transaction(async tx => {
        const manual = manualForSession(await reviewManualValue(tx), input.session);
        const running = await tx.all<{ id: string; started: number }>("SELECT id,started FROM review_runs WHERE status='running'");
        if (running.some(row => Number(row.started) + input.leaseMs > input.now)) {
          return { due: false, active: true, cooldown: false, unreviewed: 0, manual: manual !== undefined, reason: "active" };
        }
        const reviewed = new Set((await tx.all<{ entry: string }>("SELECT entry FROM reviewed_turns WHERE session=?", input.session)).map(row => row.entry));
        const raw = await meta(tx, "owner-policy");
        const cooldown = manual === undefined && await reviewCoolingDown(tx, input.session, raw ? hash(raw) : "", input.now, input.cooldownMs);
        const turns = [...new Map(sanitizeTurns(input.turns)
          .filter(turn => turn.at > input.since && turn.at <= input.now && !reviewed.has(turn.inputEntry))
          .map(turn => [turn.inputEntry, turn] as const)).values()];
        const due = manual !== undefined || turns.length >= input.batch || turns.some(turn => turn.signal);
        return {
          due: due && !cooldown, active: false, cooldown, unreviewed: turns.length, manual: manual !== undefined,
          reason: due ? (manual !== undefined ? "manual" : turns.length >= input.batch ? "batch" : "signal") : "not_due",
        };
      });
    },
    async reviewClaim(input: {
      session: string; owner?: string; policyDigest: string; provider: string; model: string; scopes: string[]; save: "auto" | "review";
      since: number; turns: unknown; batch: number; cooldownMs: number; leaseMs: number; now: number;
    }) {
      return db.transaction(async tx => {
        const raw = await meta(tx, "owner-policy");
        if (!raw || hash(raw) !== input.policyDigest ||
            !learningForReviewRun(raw, { provider: input.provider, model: input.model, scopes: input.scopes, save: input.save, started: input.now })) {
          return { reason: "policy_changed" } as const;
        }
        const old = await tx.all<{ id: string; started: number }>("SELECT id,started FROM review_runs WHERE status='running'");
        if (old.some(row => Number(row.started) + input.leaseMs > input.now)) return { reason: "active" } as const;
        for (const row of old) {
          await tx.run("UPDATE review_runs SET status='failed', finished=?, error='lease_expired' WHERE id=? AND status='running'", input.now, row.id);
        }
        const manual = manualForSession(await reviewManualValue(tx), input.session);
        if (manual === undefined && await reviewCoolingDown(tx, input.session, input.policyDigest, input.now, input.cooldownMs)) {
          return { reason: "cooldown" } as const;
        }
        const reviewed = new Set((await tx.all<{ entry: string }>("SELECT entry FROM reviewed_turns WHERE session=?", input.session)).map(row => row.entry));
        const turns = [...new Map(sanitizeTurns(input.turns)
          .filter(turn => turn.at > input.since && turn.at <= input.now && !reviewed.has(turn.inputEntry))
          .map(turn => [turn.inputEntry, turn] as const)).values()].sort((a, b) => a.at - b.at).slice(0, REVIEW_MAX_TURNS);
        if (turns.length === 0) {
          if (manual !== undefined) await tx.run("DELETE FROM meta WHERE key='review-manual'");
          return { reason: "no_turns" } as const;
        }
        if (manual === undefined && turns.length < input.batch && !turns.some(turn => turn.signal)) {
          return { reason: "not_due", unreviewed: turns.length } as const;
        }
        const existing = sanitizeExisting(await reviewRows(tx, input.scopes), input.scopes);
        const runId = randomUUID();
        await setMeta(tx, "review-targets", JSON.stringify({ runId, refs: existing.flatMap(record => record.target ? [record.target] : []) }));
        await tx.run("INSERT INTO review_runs(id,started,finished,status,provider,model,turns,input,output,cacheRead,cacheWrite,duration,saved,pending,rejected,duplicates,error,policy,evidence,session,scopes,save,owner) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          runId, input.now, null, "running", input.provider, input.model, turns.length,
          0, 0, 0, 0, 0, 0, 0, 0, 0, null, input.policyDigest, JSON.stringify(turns),
          input.session, JSON.stringify(input.scopes), input.save, input.owner ?? null);
        if (manual !== undefined) await tx.run("DELETE FROM meta WHERE key='review-manual'");
        const run: ReviewRunRow = {
          id: runId, started: input.now, status: "running", provider: input.provider, model: input.model,
          turns: turns.length, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, duration: 0,
          saved: 0, pending: 0, rejected: 0, duplicates: 0,
        };
        return { run, turns, existing } as const;
      });
    },
    async reviewAuthorize(input: { runId: string; session: string; owner?: string; leaseMs?: number; now: number }) {
      return db.transaction(async tx => {
        const row = await tx.get<Record<string, unknown>>("SELECT * FROM review_runs WHERE id=?", input.runId);
        if (!row) return { ok: false, reason: "unknown_run" } as const;
        if (String(row.session) !== input.session || (input.owner !== undefined && String(row.owner ?? "") !== input.owner)) {
          return { ok: false, reason: "session_mismatch" } as const;
        }
        if (String(row.status) !== "running") return { ok: false, reason: "not_running" } as const;
        const started = Number(row.started);
        if (input.leaseMs !== undefined && started + input.leaseMs <= input.now) return { ok: false, reason: "lease_expired" } as const;
        const raw = await meta(tx, "owner-policy");
        const scopes = parseJson<string[]>(String(row.scopes)) ?? [];
        if (!raw || hash(raw) !== String(row.policy ?? "") ||
            !learningForReviewRun(raw, {
              provider: String(row.provider), model: String(row.model), scopes,
              save: String(row.save), started,
            })) {
          return { ok: false, reason: "revoked" } as const;
        }
        return { ok: true } as const;
      });
    },
    async reviewCommit(input: {
      runId: string; session?: string; owner?: string; policyDigest: string; allowed: boolean;
      status: "ok" | "error" | "cancelled" | "timeout";
      errorCode?: string; rawOutput?: string; rawVerification?: string; usage?: { input?: unknown; output?: unknown; cacheRead?: unknown; cacheWrite?: unknown };
      durationMs?: unknown; leaseMs?: number; now: number;
      stillAuthorized?: () => Promise<boolean> | boolean;
    }) {
      const outcome = await db.transaction(async tx => {
        const row = await tx.get<Record<string, unknown>>("SELECT * FROM review_runs WHERE id=?", input.runId);
        if (!row) throw Error("Unknown review run");
        if ((input.session !== undefined && String(row.session) !== input.session) ||
            (input.owner !== undefined && String(row.owner ?? "") !== input.owner)) {
          return { status: "rejected", error: "session_mismatch" } as const;
        }
        if (String(row.status) !== "running") {
          return { status: String(row.status), duplicate: true, saved: Number(row.saved), pending: Number(row.pending),
            rejected: Number(row.rejected), duplicates: Number(row.duplicates) } as const;
        }
        const usage = {
          input: usageValue(input.usage?.input), output: usageValue(input.usage?.output),
          cacheRead: usageValue(input.usage?.cacheRead), cacheWrite: usageValue(input.usage?.cacheWrite),
        };
        const duration = usageValue(input.durationMs, 3_600_000);
        const started = Number(row.started);
        if (input.leaseMs !== undefined && started + input.leaseMs <= input.now) {
          await tx.run("UPDATE review_runs SET status='failed', finished=?, error='lease_expired', input=?, output=?, cacheRead=?, cacheWrite=?, duration=? WHERE id=?",
            input.now, usage.input, usage.output, usage.cacheRead, usage.cacheWrite, duration, input.runId);
          return { status: "failed", error: "lease_expired" } as const;
        }
        const raw = await meta(tx, "owner-policy");
        const scopes = parseJson<string[]>(String(row.scopes)) ?? [];
        const stillAuthorized = !input.allowed || !raw || hash(raw) !== String(row.policy ?? "") || hash(raw) !== input.policyDigest ||
          !learningForReviewRun(raw, {
            provider: String(row.provider), model: String(row.model), scopes, save: String(row.save), started,
          }) || (input.stillAuthorized ? !(await input.stillAuthorized()) : false);
        if (stillAuthorized) {
          await tx.run("UPDATE review_runs SET status='rejected', finished=?, error='revoked', input=?, output=?, cacheRead=?, cacheWrite=?, duration=? WHERE id=?",
            input.now, usage.input, usage.output, usage.cacheRead, usage.cacheWrite, duration, input.runId);
          return { status: "rejected", error: "revoked" } as const;
        }
        if (input.status !== "ok") {
          const stored = input.status === "cancelled" ? "cancelled" : input.status === "timeout" ? "timeout" : "failed";
          const error = String(input.errorCode || input.status).slice(0, 80);
          await tx.run("UPDATE review_runs SET status=?, finished=?, error=?, input=?, output=?, cacheRead=?, cacheWrite=?, duration=? WHERE id=?",
            stored, input.now, error, usage.input, usage.output, usage.cacheRead, usage.cacheWrite, duration, input.runId);
          return { status: stored, error } as const;
        }
        const parsed = parseReviewOutput(input.rawOutput ?? "");
        if (!parsed.ok) {
          await tx.run("UPDATE review_runs SET status='failed', finished=?, error=?, input=?, output=?, cacheRead=?, cacheWrite=?, duration=? WHERE id=?",
            input.now, parsed.error, usage.input, usage.output, usage.cacheRead, usage.cacheWrite, duration, input.runId);
          return { status: "failed", error: parsed.error } as const;
        }
        const session = String(row.session);
        const save = String(row.save) === "auto" ? "auto" : "review";
        const evidence = parseJson<ReviewTurn[]>(String(row.evidence));
        if (!Array.isArray(evidence) || evidence.length === 0) {
          await tx.run("UPDATE review_runs SET status='failed', finished=?, error='missing_evidence', input=?, output=?, cacheRead=?, cacheWrite=?, duration=? WHERE id=?",
            input.now, usage.input, usage.output, usage.cacheRead, usage.cacheWrite, duration, input.runId);
          return { status: "failed", error: "missing_evidence" } as const;
        }
        const sources = sourceMap(evidence);
        const claimTargets = parseJson<{ runId: string; refs: RecordReference[] }>(await meta(tx, "review-targets") ?? "");
        const refs = claimTargets?.runId === input.runId ? claimTargets.refs : [];
        const offered = new Map(refs.map(ref => [ref.id, ref]));
        const verdicts = parseReviewVerification(input.rawVerification, reviewVerificationCandidates(parsed.candidates, evidence, scopes, refs));
        const excluded = await exclusions(tx);
        const excludedIds = new Set(excluded.map(item => item.id));
        const existingRecords = await reviewRows(tx, scopes);
        const pendingRows = (await tx.all<{ scope: string; kind: string; date: string; text: string }>(
          "SELECT scope,kind,date,text FROM candidates WHERE status='pending'")).map(row => ({
            scope: row.scope, kind: row.kind, date: row.date, text: row.text,
          }));
        let saved = 0, pending = 0, rejected = 0, duplicates = 0;

        type WorkItem = {
          candidate: (typeof parsed.candidates)[number];
          check: Extract<Awaited<ReturnType<typeof checkCandidate>>, { ok: true }>;
          normalized: string;
          candidateId: string;
          recordId: string;
          targets?: ReviewCandidateRow["targets"];
          possibleForgotten: boolean;
          batchDuplicate: boolean;
          batchConflict: boolean;
        };
        const items: WorkItem[] = [];
        for (const candidate of parsed.candidates) {
          const check = checkCandidate(candidate, evidence, scopes, sources.get(candidate.sourceEntry));
          if (!check.ok || verdicts.get(candidate) === "unsupported") { rejected++; continue; }
          const targets = candidate.targets?.flatMap(ref => {
            const original = offered.get(ref.id);
            if (!original || original.version !== ref.version || original.revision !== ref.revision) return [];
            const record = existingRecords.find(row => row.id === ref.id && row.scope === candidate.scope &&
              row.kind === candidate.kind && row.version === ref.version && row.revision === ref.revision && row.targetCurrent);
            return record ? [record] : [];
          });
          if (candidate.targets && targets?.length !== candidate.targets.length) { rejected++; continue; }
          const normalized = normalizeText(candidate.text);
          const candidateId = candidateIdFor(candidate.kind, candidate.scope, candidate.date,
            targets ? JSON.stringify([normalized, candidate.targets]) : normalized);
          const recordId = recordIdFor(session, candidate.sourceEntry, candidate.kind, candidate.scope, candidate.date, normalized);
          if (excludedIds.has(recordId) || matchesExactTombstone(excluded, { value: candidate.text }) ||
              matchesExactTombstone(excluded, { session, entry: candidate.sourceEntry })) {
            rejected++; continue;
          }
          const knownCandidate = await tx.get<{ status: string }>("SELECT status FROM candidates WHERE id=?", candidateId);
          if (knownCandidate) {
            if (knownCandidate.status === "dismissed" || knownCandidate.status === "rejected") rejected++;
            else duplicates++;
            continue;
          }
          const possibleForgotten = !!matchesPossibleTombstone(excluded, {
            scope: candidate.scope, text: candidate.text,
            topics: candidate.kind === "preference" ? preferenceTopicNames(candidate.text) : [],
          });
          items.push({ candidate, check, normalized, candidateId, recordId, targets, possibleForgotten, batchDuplicate: false, batchConflict: false });
        }
        for (let i = 0; i < items.length; i++) {
          const left = items[i]!;
          if (left.batchDuplicate) continue;
          const statement: Statement = { kind: left.candidate.kind, scope: left.candidate.scope, date: left.candidate.date, text: left.candidate.text };
          for (const candidateRow of pendingRows) {
            const relation = relationToRecord(statement, candidateRow);
            if (relation === "duplicate") { left.batchDuplicate = true; break; }
            if (relation === "conflict") left.batchConflict = true;
          }
          if (left.batchDuplicate) { duplicates++; continue; }
          for (let j = i + 1; j < items.length; j++) {
            const right = items[j]!;
            if (right.batchDuplicate) continue;
            const relation = relationToRecord(statement, {
              kind: right.candidate.kind, scope: right.candidate.scope, date: right.candidate.date, text: right.candidate.text,
            });
            if (relation === "duplicate") {
              right.batchDuplicate = true;
              duplicates++;
            } else if (relation === "conflict") {
              left.batchConflict = true;
              right.batchConflict = true;
            }
          }
        }
        for (const item of items) {
          if (item.batchDuplicate) continue;
          const { candidate, check } = item;
          let duplicateActive = false;
          let conflictRecord: (typeof existingRecords)[number] | undefined;
          for (const record of existingRecords) {
            if (item.targets?.some(target => target.id === record.id)) continue;
            const relation = relationToRecord(candidate, record);
            if (relation === "duplicate") { duplicateActive = true; break; }
            if (relation === "conflict") { conflictRecord = record; break; }
          }
          if (duplicateActive) { duplicates++; continue; }
          const topicName = candidate.kind === "preference" ? preferenceTopicName(candidate.text) : undefined;
          const provenance: Provenance = {
            basis: candidate.basis, session, entry: candidate.sourceEntry, recorded: check.sourceDate, quote: candidate.quote,
            run: input.runId,
            ...(check.source.type === "tool" && check.source.toolName ? { tool: check.source.toolName } : {}),
            ...(topicName ? { topic: topicName } : {}),
          };
          const existingSnapshot = item.targets ?? (conflictRecord
            ? { id: conflictRecord.id, version: conflictRecord.version, revision: conflictRecord.revision, kind: conflictRecord.kind,
                scope: conflictRecord.scope, date: conflictRecord.date, text: safeExistingText(conflictRecord.text) }
            : undefined);
          const supported = verdicts.get(candidate) === "supported";
          const reason = conflictRecord || item.batchConflict ? "conflict" : item.possibleForgotten ? "possibly_forgotten" :
            check.pendingReason ?? (supported ? "manual_review" : "needs_verification");
          const autoSave = save === "auto" && !item.targets && !conflictRecord && !item.batchConflict && !item.possibleForgotten &&
            !check.pendingReason && check.autoSave && supported && (candidate.kind === "preference" || candidate.kind === "lesson");
          if (autoSave) {
            try {
              await insert(tx, {
                id: item.recordId, version: 1, kind: candidate.kind, scope: candidate.scope, date: candidate.date, text: candidate.text,
                source: `conversation:${session}:${candidate.sourceEntry}`, originRevision: hash(candidate.text),
                revision: hash(candidate.text), provenance,
              });
              await tx.run("INSERT INTO candidates(id,run,created,kind,scope,date,text,quote,basis,sourceSession,sourceEntry,status,reason,recordId,existing,provenance) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                item.candidateId, input.runId, input.now, candidate.kind, candidate.scope, candidate.date, candidate.text,
                candidate.quote, candidate.basis, session, candidate.sourceEntry, "saved", "auto", item.recordId, null, JSON.stringify(provenance));
              await bumpGeneration(tx);
              existingRecords.push({
                id: item.recordId, version: 1, revision: hash(candidate.text), kind: candidate.kind, scope: candidate.scope,
                date: candidate.date, text: candidate.text, targetCurrent: true,
              });
              saved++;
              continue;
            } catch {
              rejected++; continue;
            }
          }
          await tx.run("INSERT INTO candidates(id,run,created,kind,scope,date,text,quote,basis,sourceSession,sourceEntry,status,reason,recordId,existing,provenance) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            item.candidateId, input.runId, input.now, candidate.kind, candidate.scope, candidate.date, candidate.text,
            candidate.quote, candidate.basis, session, candidate.sourceEntry, "pending", reason, null,
            existingSnapshot ? JSON.stringify(existingSnapshot) : null, JSON.stringify(provenance));
          pending++;
        }
        await tx.run("UPDATE review_runs SET status='completed', finished=?, input=?, output=?, cacheRead=?, cacheWrite=?, duration=?, saved=?, pending=?, rejected=?, duplicates=? WHERE id=?",
          input.now, usage.input, usage.output, usage.cacheRead, usage.cacheWrite, duration, saved, pending, rejected, duplicates, input.runId);
        for (const turn of evidence) {
          await tx.run("INSERT OR IGNORE INTO reviewed_turns(session,entry,at,run) VALUES(?,?,?,?)", session, turn.inputEntry, turn.at, input.runId);
        }
        return { status: "completed", saved, pending, rejected, duplicates } as const;
      });
      if (outcome.status === "completed") await syncState();
      return outcome;
    },
    async approveCandidate(id: string) {
      const result = await db.transaction(async tx => {
        const row = await tx.get<Record<string, unknown>>("SELECT * FROM candidates WHERE id=?", id);
        if (!row || String(row.status) !== "pending") throw Error("Candidate is not pending");
        const candidate = candidateFromRow(row);
        if (!REVIEW_KINDS.includes(candidate.kind as typeof REVIEW_KINDS[number]) ||
            !validDate(candidate.date) || !candidate.text.trim() || !candidate.scope.trim()) {
          throw Error("Invalid candidate");
        }
        if (looksSecret(candidate.text) || looksSecret(candidate.quote) || looksInjection(candidate.text) || looksInjection(candidate.quote)) {
          throw Error("Invalid candidate");
        }
        const targets = candidate.targets ?? (candidate.existing ? [candidate.existing] : []);
        const [primary, ...merged] = await readReviewTargets(tx, targets, candidate.scope, candidate.kind);
        const excluded = await exclusions(tx);
        const normalized = normalizeText(candidate.text);
        const recordId = recordIdFor(candidate.sourceSession, candidate.sourceEntry, candidate.kind, candidate.scope, candidate.date, normalized);
        if (excluded.some(item => item.id === recordId) ||
            matchesExactTombstone(excluded, { value: candidate.text }) ||
            matchesExactTombstone(excluded, { session: candidate.sourceSession, entry: candidate.sourceEntry })) {
          throw Error("This candidate was withdrawn and cannot be restored from old conversation evidence.");
        }
        const topics = candidate.kind === "preference" ? preferenceTopicNames(candidate.text) : [];
        if (matchesPossibleTombstone(excluded, { scope: candidate.scope, text: candidate.text, topics }) &&
            candidate.reason !== "possibly_forgotten") {
          throw Error("This candidate may match a forgotten memory; refresh candidates and review it again.");
        }
        const existingView = await reviewRows(tx, [candidate.scope]);
        for (const record of existingView) {
          if (record.kind !== candidate.kind) continue;
          const relation = relationToRecord(candidate, record);
          if (targets.some(target => target.id === record.id)) continue;
          if (relation === "duplicate") {
            if (targets.length) throw Error("Memory changed; this edit would duplicate another record.");
            await tx.run("UPDATE candidates SET status='saved', recordId=?, reason='duplicate' WHERE id=?", record.id, id);
            return { status: "saved", recordId: record.id, duplicate: true } as const;
          }
          if (relation === "conflict") {
            throw Error("Memory changed; this candidate conflicts with a current record. Refresh candidates and review again.");
          }
        }
        const fallbackDate = new Date().toISOString().slice(0, 10);
        const recorded = candidate.provenance?.recorded && validDate(candidate.provenance.recorded)
          ? candidate.provenance.recorded : fallbackDate;
        const topicName = candidate.kind === "preference" ? (candidate.provenance?.topic ?? preferenceTopicName(candidate.text)) : undefined;
        const provenance: Provenance = {
          ...(candidate.provenance ?? {}), basis: candidate.basis, session: candidate.sourceSession,
          entry: candidate.sourceEntry, recorded, quote: candidate.quote,
          ...(topicName ? { topic: topicName } : {}),
        };
        if (primary) {
          for (const record of [primary, ...merged]) {
            await tx.run("DELETE FROM records WHERE id=?", record.id);
            await tombstoneRecord(tx, record);
          }
          for (const record of merged) {
            await tx.run("INSERT INTO excluded(id,version) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET version=max(version,excluded.version)",
              record.id, record.version + 1);
          }
          const corrected = await insert(tx, {
            ...primary, kind: candidate.kind, scope: candidate.scope, date: candidate.date, text: candidate.text,
            source: `conversation:${candidate.sourceSession}:${candidate.sourceEntry}`,
            revision: hash(candidate.text), version: primary.version + 1, provenance,
          }, false, true);
          await bumpGeneration(tx);
          await tx.run("UPDATE candidates SET status='saved', recordId=?, reason=? WHERE id=?", corrected.id, merged.length ? "approved_merge" : "approved_correction", id);
          return { status: "saved", recordId: corrected.id, corrected: true } as const;
        }
        const created = await insert(tx, {
          id: recordId, version: 1, kind: candidate.kind, scope: candidate.scope, date: candidate.date, text: candidate.text,
          source: `conversation:${candidate.sourceSession}:${candidate.sourceEntry}`, originRevision: hash(candidate.text),
          revision: hash(candidate.text), provenance,
        });
        await bumpGeneration(tx);
        await tx.run("UPDATE candidates SET status='saved', recordId=?, reason='approved' WHERE id=?", created.id, id);
        return { status: "saved", recordId: created.id } as const;
      });
      await syncState();
      return result;
    },
    async dismissCandidate(id: string) {
      await db.transaction(async tx => {
        const row = await tx.get<Record<string, unknown>>("SELECT * FROM candidates WHERE id=?", id);
        if (!row || String(row.status) !== "pending") throw Error("Candidate is not pending");
        const candidate = candidateFromRow(row);
        await tx.run("UPDATE candidates SET status='dismissed', reason='owner' WHERE id=?", id);
        await addTombstone(tx, { kind: "value", valueHash: valueHash(candidate.text) });
        const tokens = [...new Set(contentTerms(candidate.text).map(termHash))].sort();
        if (tokens.length > 0) await addTombstone(tx, { kind: "similar", scope: candidate.scope, tokens });
        await bumpGeneration(tx);
      });
      await syncState();
    },
    async clearReview() {
      await db.transaction(tx => clearReviewTx(tx));
    },
    /** Explicit owner review after inspecting the records; clears a blocked review state and trusts the visible records. */
    async confirmReview(): Promise<MemoryState> {
      await db.transaction(async tx => {
        for (const row of await tx.all<Row>("SELECT * FROM records")) {
          const seen = await tx.get<VersionRow>("SELECT id,version,revision FROM versions WHERE id=?", row.id);
          if (!seen || seen.version < row.version) await setVersion(tx, row.id, row.version, row.revision);
        }
        const next = (await generation(tx)) + 1;
        await setMeta(tx, "generation", String(next));
        await tx.run("DELETE FROM meta WHERE key='blocked'");
      });
      await syncState();
      return await store.state();
    },
  };
  return store;
}
