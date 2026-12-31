import { createHash, randomUUID } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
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
export type Entry = Input & { id: string; version: number; source: string; originRevision: string; revision: string };
type Row = Omit<Entry, "text"> & { body: string | null; file: string | null; linked: number };
type Exclusion = { id: string; version: number };
type Snapshot = { schema: 1; records: Entry[]; excluded: Exclusion[]; omitted: string[] };

function hash(text: string) {
  return createHash("sha256").update(text).digest("hex");
}

function validate(input: Input) {
  if (!kinds.includes(input.kind) || !input.scope.trim() || !input.text.trim() ||
      !/^\d{4}-\d{2}-\d{2}$/.test(input.date) ||
      new Date(input.date).toISOString().slice(0, 10) !== input.date) throw Error("Invalid memory");
}

function read(path: string) {
  const stat = lstatSync(path);
  if (realpathSync(path) !== path || !stat.isFile() || stat.nlink !== 1 || stat.size > 1048576) {
    throw Error("Unavailable source");
  }
  return readFileSync(path, "utf8");
}

export async function openMemory(directory: string, openNodeSqliteDatabase: (path: string) => Promise<Database>) {
  const root = resolve(directory);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  if (realpathSync(root) !== root || (lstatSync(root).mode & 0o077)) throw Error("Use a private memory directory");
  const path = join(root, "memory.sqlite");
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    const stat = lstatSync(path + suffix, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1)) throw Error("Unsafe database path");
  }
  const db = await openNodeSqliteDatabase(path);
  chmodSync(path, 0o600);
  await db.exec(`
    CREATE TABLE IF NOT EXISTS records(
      id TEXT PRIMARY KEY, version INTEGER, kind TEXT, scope TEXT, date TEXT,
      source TEXT, originRevision TEXT, revision TEXT, body TEXT, file TEXT, linked INTEGER
    );
    CREATE TABLE IF NOT EXISTS excluded(id TEXT PRIMARY KEY, version INTEGER);
  `);

  async function current(tx: SqliteExecutor, row: Row): Promise<Entry> {
    const { body, file, linked, ...entry } = row;
    const text = file ? read(file) : body!;
    const revision = hash(text);
    if (revision !== entry.revision) {
      entry.version++;
      entry.revision = revision;
      await tx.run("UPDATE records SET revision=?,version=? WHERE id=?", revision, entry.version, entry.id);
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
    return entry;
  }

  return {
    close: () => db.close(),
    remember(input: Input) {
      return db.transaction(tx => insert(tx, { ...input, id: randomUUID(), version: 1,
        source: "owner", originRevision: hash(input.text), revision: hash(input.text) }));
    },
    fromFile(input: Omit<Input, "text">, filename: string, mode: "link" | "import") {
      return db.transaction(async tx => {
        const source = resolve(filename);
        if (await tx.get("SELECT id FROM records WHERE source=?", source)) throw Error("Source already in memory");
        const text = read(source);
        return insert(tx, { ...input, text, id: randomUUID(), version: 1, source,
          originRevision: hash(text), revision: hash(text) }, mode === "link");
      });
    },
    list() {
      return db.transaction(async tx => {
        const entries: Entry[] = [];
        for (const row of await tx.all<Row>("SELECT * FROM records ORDER BY date DESC,id")) {
          try { entries.push(await current(tx, row)); }
          catch (error) {
            if (!row.file) throw error;
            const { file, body, linked, ...entry } = row;
            entries.push({ ...entry, text: "" });
          }
        }
        return entries;
      });
    },
    catalog(scope: string) {
      return db.all<Pick<Entry, "id" | "kind" | "date" | "scope" | "source">>(
        "SELECT id,kind,date,scope,source FROM records WHERE scope=? AND kind<>'inference' ORDER BY date DESC,id", scope);
    },
    byId(scope: string, id: string) {
      return db.transaction(async tx => {
        const row = await tx.get<Row>("SELECT * FROM records WHERE scope=? AND id=?", scope, id);
        return row && row.kind !== "inference" ? current(tx, row) : undefined;
      });
    },
    read(scope: string, reference: Pick<Entry, "id" | "version" | "revision">) {
      return db.transaction(async tx => {
        const row = await tx.get<Row>("SELECT * FROM records WHERE scope=? AND id=?", scope, reference.id);
        if (!row || row.kind === "inference") return undefined;
        const entry = await current(tx, row);
        return entry.version === reference.version && entry.revision === reference.revision ? entry : undefined;
      });
    },
    search(scope: string, terms: string[]) {
      return db.transaction(async tx => {
        const hits: { entry: Entry; score: number }[] = [];
        const queries = terms.slice(0, 4).map(t => t.trim().toLowerCase()).filter(Boolean);
        for (const row of await tx.all<Row>("SELECT * FROM records WHERE scope=? ORDER BY date DESC,id", scope)) {
          if (row.kind === "inference") continue;
          const entry = await current(tx, row);
          const body = entry.text.toLowerCase();
          const score = queries.reduce((sum, q) =>
            sum + (entry.id === q ? 100 : entry.date === q ? 10 : body.includes(q) ? 1 : 0), 0);
          if (score) hits.push({ entry, score });
        }
        return hits.sort((a, b) => b.score - a.score).slice(0, 3).map(hit => hit.entry);
      });
    },
    correct(expected: Entry, text: string) {
      return db.transaction(async tx => {
        const row = await tx.get<Row>("SELECT * FROM records WHERE id=?", expected.id);
        const live = row && await current(tx, row);
        if (!live || live.version !== expected.version || live.revision !== expected.revision) {
          throw Error("Memory changed");
        }
        await tx.run("DELETE FROM records WHERE id=?", live.id);
        return insert(tx, { ...live, text, revision: hash(text), version: live.version + 1 });
      });
    },
    forget(expected: Entry) {
      return db.transaction(async tx => {
        if (!await tx.runCounted("DELETE FROM records WHERE id=? AND version=?", expected.id, expected.version)) {
          throw Error("Memory changed");
        }
        await tx.run("INSERT INTO excluded VALUES(?,?)", expected.id, expected.version + 1);
      });
    },
    snapshot(): Promise<Snapshot> {
      return db.transaction(async tx => {
        const records: Entry[] = [], omitted: string[] = [];
        for (const row of await tx.all<Row>("SELECT * FROM records")) {
          if (row.linked) omitted.push(row.id);
          else records.push(await current(tx, row));
        }
        return { schema: 1, records, omitted, excluded: await tx.all<Exclusion>("SELECT * FROM excluded") };
      });
    },
    // The caller must obtain the latest manifest independently of the backup.
    restore(snapshot: Snapshot, latest: Snapshot) {
      return db.transaction(async tx => {
        if (snapshot.schema !== 1 || latest.schema !== 1 || await tx.get("SELECT id FROM records LIMIT 1")) {
          throw Error("Restore requires an empty collection and supported manifests");
        }
        for (const { id, version } of [...latest.excluded, ...snapshot.excluded]) {
          await tx.run("INSERT INTO excluded VALUES(?,?) ON CONFLICT(id) DO UPDATE SET version=max(version,excluded.version)", id, version);
        }
        for (const entry of snapshot.records) {
          const valid = latest.records.find(r => r.id === entry.id);
          if (valid && valid.version === entry.version && valid.revision === entry.revision &&
              !await tx.get("SELECT id FROM excluded WHERE id=?", entry.id)) await insert(tx, valid);
        }
      });
    },
  };
}
