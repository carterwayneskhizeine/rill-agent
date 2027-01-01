import { createHash, randomUUID } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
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

const kinds = ["fact", "event", "plan", "preference", "note", "inference"] as const;
type Input = { kind: typeof kinds[number]; scope: string; date: string; text: string };
export type Entry = Input & { id: string; version: number; source: string; originRevision: string; revision: string; unavailable?: true };
type Row = Omit<Entry, "text" | "unavailable"> & { body: string | null; file: string | null; linked: number };
type Exclusion = { id: string; version: number };
type Omitted = { id: string; kind: Input["kind"]; scope: string; date: string; source: string; version: number; revision: string };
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
export type EntryLookup =
  | { status: "ok"; entry: Entry }
  | { status: "empty" }
  | { status: "missing"; id: string };
export type SearchResult = { hits: Entry[]; unavailable: string[] };
export type Verification = { ok: true } | { ok: false; problem: string };

function hash(text: string) {
  return createHash("sha256").update(text).digest("hex");
}

function validate(input: Input) {
  if (!kinds.includes(input.kind) || !input.scope.trim() || !input.text.trim() ||
      !/^\d{4}-\d{2}-\d{2}$/.test(input.date) ||
      new Date(input.date).toISOString().slice(0, 10) !== input.date) throw Error("Invalid memory");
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
  return !!item && typeof item.id === "string" && item.id.length > 0 &&
    Number.isInteger(item.version) && (item.version as number) > 0;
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
        typeof item.revision !== "string" || hash(item.text!) !== item.revision) return false;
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
        Number.isInteger(row.version) && (row.version as number) > 0 && typeof row.revision === "string";
    });
}

function parseJson<T>(text: string): T | undefined {
  try { return JSON.parse(text) as T; } catch { return undefined; }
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
  `);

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

  function stateRows(tx: SqliteExecutor, gen: number) {
    return Promise.all([
      tx.all<VersionRow>("SELECT id,version,revision FROM versions ORDER BY id"),
      tx.all<Exclusion>("SELECT id,version FROM excluded ORDER BY id"),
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
    const { body, file, linked, ...entry } = row;
    const text = file ? read(file) : body!;
    const revision = hash(text);
    if (revision !== entry.revision) {
      entry.version++;
      entry.revision = revision;
      await tx.run("UPDATE records SET revision=?,version=? WHERE id=?", revision, entry.version, entry.id);
      await setVersion(tx, entry.id, entry.version, revision);
      await bumpGeneration(tx);
      onChange?.();
    }
    return { ...entry, text };
  }

  async function insert(tx: SqliteExecutor, entry: Entry, link = false) {
    validate(entry);
    const { id, version, kind, scope, date, source, originRevision, text } = entry;
    if (Buffer.byteLength(text) > 1048576 || hash(text) !== entry.revision ||
        await tx.get("SELECT id FROM excluded WHERE id=?", id)) throw Error("Invalid or withdrawn memory");
    let file: string | null = null;
    if (link) file = source;
    else if (kind === "preference" || kind === "note" || kind === "plan") {
      // A new file prevents a competing editor's changes from being overwritten.
      file = join(root, randomUUID() + ".md");
      writeFileSync(file, text, { mode: 0o600, flag: "wx", flush: true });
    }
    await tx.run("INSERT INTO records VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      id, version, kind, scope, date, source, originRevision, entry.revision, file ? null : text, file, Number(link));
    await setVersion(tx, id, version, entry.revision);
    return entry;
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
    async learn(input: Input, topic: string, source: string, expected: string, allowed: () => boolean) {
      const id = hash(JSON.stringify(["preference", input.scope, topic]));
      const saved = await db.transaction(async tx => {
        if (!allowed() || await meta(tx, "owner-policy") !== expected ||
            await tx.get("SELECT id FROM versions WHERE id=?", id) ||
            await tx.get("SELECT id FROM excluded WHERE id=?", id) ||
            await tx.get("SELECT id FROM records WHERE scope=? AND kind='preference' AND source NOT LIKE 'conversation:%'", input.scope)) return false;
        const revision = hash(input.text);
        await insert(tx, { ...input, id, source, version: 1, revision, originRevision: revision });
        await bumpGeneration(tx);
        if (!allowed()) throw Error("Learning permission changed");
        return true;
      });
      if (saved) await syncState();
      return saved;
    },
    async remember(input: Input) {
      const entry = await db.transaction(async tx => {
        const result = await insert(tx, { ...input, id: randomUUID(), version: 1,
          source: "owner", originRevision: hash(input.text), revision: hash(input.text) });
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
        const entry = await insert(tx, { ...input, text, id: randomUUID(), version: 1, source,
          originRevision: hash(text), revision: hash(text) }, mode === "link");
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
            const { file, body, linked, ...entry } = row;
            result.push({ ...entry, text: "", unavailable: true });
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
        const entry = await insert(tx, { ...live, text, revision: hash(text), version: live.version + 1 });
        await bumpGeneration(tx);
        return entry;
      });
      await syncState();
      return result;
    },
    async forget(expected: Entry) {
      await db.transaction(async tx => {
        if (!await tx.runCounted("DELETE FROM records WHERE id=? AND version=?", expected.id, expected.version)) {
          throw Error("Memory changed");
        }
        await tx.run("INSERT INTO excluded VALUES(?,?) ON CONFLICT(id) DO UPDATE SET version=max(version,excluded.version)",
          expected.id, expected.version + 1);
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
            omitted.push({ id: row.id, kind: row.kind, scope: row.scope, date: row.date, source: row.source,
              version: row.version, revision: row.revision });
          } else {
            const { file, body, linked, ...rest } = row;
            const entry = await current(tx, row, () => { dirty = true; });
            records.push(entry);
          }
        }
        return { schema: 2 as const, kind: "memory-backup" as const, generation: await generation(tx),
          records, omitted, excluded: await tx.all<Exclusion>("SELECT id,version FROM excluded ORDER BY id") };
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
      const mergedExcluded = new Map<string, number>();
      for (const item of [...trusted.excluded, ...snapshot.excluded]) {
        mergedExcluded.set(item.id, Math.max(mergedExcluded.get(item.id) ?? 0, item.version));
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
          for (const item of mergedExcluded) {
            await tx.run("INSERT INTO excluded VALUES(?,?) ON CONFLICT(id) DO UPDATE SET version=max(version,excluded.version)", item[0], item[1]);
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
              await insert(tx, entry);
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
            await tx.run("INSERT INTO records VALUES(?,?,?,?,?,?,?,?,?,?,?)",
              item.id, item.version, item.kind, item.scope, item.date, item.source, "", item.revision, null, item.source, 1);
            await setVersion(tx, item.id, item.version, item.revision);
            report.restored.push(item.id);
          }
          await setMeta(tx, "generation", String(report.generation));
          await tx.run("DELETE FROM meta WHERE key='blocked'");
        });
      } catch (error) {
        if ((error as Error).message === "Restore requires an empty memory collection") throw error;
        return await block("Restore blocked: " + (error as Error).message);
      }
      await syncState();
      return report;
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
