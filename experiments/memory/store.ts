import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface RecordInput {
  id: string;
  kind: "note" | "episode" | "metric";
  scope: string;
  date: string;
  source: string;
  text: string;
  value?: number;
}
export type Memory = RecordInput & { revision: string };
type Correction = Pick<RecordInput, "date" | "source" | "text" | "value">;

function identifier(id: string) {
  if (!/^[a-z][a-z0-9_-]{0,47}$/.test(id)) throw Error("Invalid record ID");
  return id;
}

function validate(record: RecordInput) {
  identifier(record.id);
  if (!["note", "episode", "metric"].includes(record.kind) ||
      !/^\d{4}-\d\d-\d\d$/.test(record.date) ||
      new Date(record.date).toISOString().slice(0, 10) !== record.date ||
      [record.scope, record.source].some(s => !s.trim() || /[\r\n]/.test(s) || s.length > 160) ||
      !record.text.trim() || record.text.length > 1000 ||
      (record.kind === "metric" ? !Number.isFinite(record.value) : record.value !== undefined)) {
    throw Error("Invalid memory record");
  }
}

function searchable({ id, date, source, text, value }: RecordInput) {
  return [id, date, source, text, value].join("\n");
}

function markdown(record: RecordInput) {
  return `Scope: ${record.scope}\nDate: ${record.date}\nSource: ${record.source}\n\n${record.text}\n`;
}

// The trial scans a small, dedicated directory. Never follow a note outside it.
function notes(dir: string): RecordInput[] {
  return readdirSync(dir).filter(name => name.endsWith(".md")).map(name => {
    const id = identifier(name.slice(0, -3));
    const path = join(dir, name);
    if (!lstatSync(path).isFile()) throw Error("Expected a regular Markdown file");
    const content = readFileSync(path, "utf8").replaceAll("\r\n", "\n");
    const match = /^Scope: (.+)\nDate: (.+)\nSource: (.+)\n\n([\s\S]*)$/.exec(content);
    if (!match) throw Error("Invalid note header");
    const [, scope, date, source, body] = match;
    return { id, kind: "note", scope, date, source, text: body.replace(/\n$/, "") };
  });
}

export class Store {
  private db: DatabaseSync;
  private dir: string;

  constructor(dir: string) {
    this.dir = dir;
    this.db = new DatabaseSync(join(dir, "memory.sqlite"));
    this.db.exec(`
      PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS records(
        id TEXT PRIMARY KEY, kind TEXT, scope TEXT, date TEXT, source TEXT, text TEXT, value REAL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS versions(id TEXT PRIMARY KEY, digest TEXT, revision TEXT) STRICT;
      CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(id UNINDEXED, body, tokenize='trigram');
    `);
  }

  close() { this.db.close(); }

  // Serialize Pi writers. Also reconcile external edits before checking a revision.
  // A rejected write must still commit removal markers found during reconciliation.
  private transaction<T>(work: (active: Map<string, Memory>) => T | Error, rebuild = false): T {
    let result: T | Error;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      result = work(this.sync(rebuild));
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    if (result instanceof Error) throw result;
    return result;
  }

  private sync(rebuild = false) {
    const active = new Map<string, Memory>();
    const versions = this.db.prepare("SELECT * FROM versions").all();
    const known = new Map(versions.map(row => [String(row.id), row]));
    const structured = this.db.prepare("SELECT * FROM records").all().map(row => {
      const { value, ...fields } = row;
      return (value === null ? fields : row) as unknown as RecordInput;
    });
    if (rebuild) this.db.exec("DELETE FROM search");
    for (const record of [...notes(this.dir), ...structured]) {
      validate(record);
      const { id, kind, scope, date, source, text, value } = record;
      if (active.has(id)) throw Error("Duplicate memory ID");
      const previous = known.get(id);
      if (previous?.revision === null) continue;
      const digest = createHash("sha256").update(JSON.stringify([kind, scope, date, source, text, value])).digest("hex");
      const changed = previous?.digest !== digest;
      const revision = changed ? randomUUID() : String(previous.revision);
      if (changed) {
        this.db.prepare("INSERT OR REPLACE INTO versions VALUES (?, ?, ?)").run(id, digest, revision);
        this.db.prepare("DELETE FROM search WHERE id = ?").run(id);
      }
      if (changed || rebuild) {
        this.db.prepare("INSERT INTO search VALUES (?, ?)").run(id, searchable(record));
      }
      active.set(id, { ...record, revision });
    }
    for (const [id, row] of known) {
      if (row.revision !== null && !active.has(id)) {
        this.db.prepare("DELETE FROM search WHERE id = ?").run(id);
        this.db.prepare("UPDATE versions SET digest = NULL, revision = NULL WHERE id = ?").run(id);
      }
    }
    return active;
  }

  rebuild() { this.transaction(active => active.size, true); }

  recall(scope: string, query: string): Memory[] {
    const terms = query.toLowerCase().trim().split(/\s+/u).filter(Boolean);
    if (!terms.length || query.length > 160 || terms.length > 12) throw Error("Use short search terms");
    const long = terms.filter(t => [...t].length >= 3);
    const short = terms.filter(t => [...t].length < 3);
    const where = short.map(() => "instr(lower(body), ?) > 0");
    const args = [...short];
    if (long.length) {
      where.push("search MATCH ?");
      args.push(long.map(t => '"' + t.replaceAll('"', '""') + '"').join(" AND "));
    }
    return this.transaction(active => {
      const hits = this.db.prepare(`SELECT id FROM search WHERE ${where.join(" AND ")} ORDER BY rank, id`).all(...args);
      const results: Memory[] = [];
      for (const hit of hits) {
        const record = active.get(String(hit.id));
        if (record?.scope !== scope) continue;
        // An independently stale index must never select an unrelated current note.
        const body = searchable(record).toLowerCase();
        if (terms.every(term => body.includes(term))) results.push(record);
        if (results.length === 5) break;
      }
      return results;
    });
  }

  current(refs: Pick<Memory, "id" | "revision">[]) {
    return this.transaction(active => refs.every(r => active.get(r.id)?.revision === r.revision));
  }

  remember(record: RecordInput) {
    validate(record);
    return this.transaction(() => {
      if (this.db.prepare("SELECT 1 FROM versions WHERE id = ?").get(record.id)) {
        return Error("Existing or removed ID");
      }
      return this.save(record, true);
    });
  }

  private save(record: RecordInput, create: boolean) {
    const { id, kind, scope, date, source, text, value } = record;
    if (kind === "note") {
      const path = join(this.dir, id + ".md");
      const target = create ? path : path + "." + randomUUID();
      writeFileSync(target, markdown(record), { flag: "wx", mode: 0o600 });
      if (!create) renameSync(target, path);
    } else {
      this.db.prepare("INSERT OR REPLACE INTO records VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(id, kind, scope, date, source, text, value ?? null);
    }
    return this.sync().get(id)!;
  }

  update(id: string, revision: string, correction: Correction) {
    return this.transaction(active => {
      const old = active.get(id);
      if (!old || old.revision !== revision) return Error("Missing or stale record");
      const next = { ...correction, id, kind: old.kind, scope: old.scope };
      validate(next);
      return this.save(next, false);
    });
  }

  forget(id: string, revision: string) {
    this.transaction(active => {
      const old = active.get(id);
      if (!old || old.revision !== revision) return Error("Missing or stale record");
      if (old.kind === "note") unlinkSync(join(this.dir, id + ".md"));
      else this.db.prepare("DELETE FROM records WHERE id = ?").run(id);
      this.sync();
    });
  }
}
