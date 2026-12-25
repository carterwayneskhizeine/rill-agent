import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { topics } from "./topics.ts";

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
export type Ref = Pick<Memory, "id" | "revision">;

function key(message: object) {
  return createHash("sha256").update(JSON.stringify(message)).digest("hex");
}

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

// Keep the passage around the last keyword (the first often names a heading).
export function excerpt(row: Memory, query: string): Memory {
  if (row.text.length <= 220) return row;
  const lower = row.text.toLowerCase();
  const positions = query.toLowerCase().trim().split(/\s+/).map(term => lower.indexOf(term));
  const start = Math.max(0, Math.max(...positions) - 80);
  const text = (start ? "…" : "") + row.text.slice(start, start + 220) + (start + 220 < row.text.length ? "…" : "");
  return { ...row, text };
}

export class Store {
  private db: DatabaseSync;
  private dir: string;
  private library?: string;

  constructor(dir: string, db = join(dir, "memory.sqlite"), library?: string) {
    this.library = library;
    this.dir = dir;
    this.db = new DatabaseSync(db);
    this.db.exec(`
      PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS records(
        id TEXT PRIMARY KEY, kind TEXT, scope TEXT, date TEXT, source TEXT, text TEXT, value REAL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS dependencies(message TEXT PRIMARY KEY, refs TEXT) STRICT;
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
    const imported = this.library ? topics(this.library) : [];
    for (const record of [...notes(this.dir), ...structured, ...imported]) {
      const topic = record.id.startsWith("topic:");
      if (!topic) validate(record);
      const { id, kind, scope, date, source, text, value } = record;
      if (active.has(id)) throw Error("Duplicate memory ID");
      const previous = known.get(id);
      if (!topic && previous?.revision === null) continue;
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

  rebuild() { return this.transaction(active => active.size, true); }

  recall(scope: string, query: string, automatic = false): Memory[] {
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
        if (!record || (!automatic && record.scope !== scope)) continue;
        // An independently stale index must never select an unrelated current note.
        const body = searchable(record).toLowerCase();
        if (!terms.every(term => body.includes(term))) continue;
        if (automatic || record.id.startsWith("topic:")) {
          // A filename or an Atlas2 heading must not qualify a paragraph for Atlas.
          const text = record.text.toLowerCase();
          if (!terms.every(term => {
            if (/^[a-z][a-z0-9]*$/.test(term)) return new RegExp("\\b" + term + "\\b").test(text);
            return !automatic || text.includes(term);
          })) continue;
        }
        results.push(record);
        if (results.length === 5) break;
      }
      return results;
    });
  }

  automatic(prompt: string) {
    const stop = new Set([
      "please", "tell", "about", "what", "the", "is", "my", "for", "me",
      "请问", "什么", "如何", "哪个", "查询", "记忆", "我的", "怎么", "项目", "使用", "请查", "帮我", "查找", "资料",
    ]);
    const words = [...new Intl.Segmenter("zh", { granularity: "word" }).segment(prompt.slice(0, 500))]
      .filter(part => part.isWordLike).map(part => part.segment.toLowerCase())
      .filter(word => word.length >= 2 && !stop.has(word));
    const query = [...new Set(words)].join(" ");
    if (!query || query.length > 160 || words.length > 12) return [];
    return this.recall("", query, true).slice(0, 2).map(row => excerpt(row, query));
  }

  // Keep revision references outside Pi transcripts. A fork copies the message
  // timestamp and content, so its dependencies survive a change of session ID.
  track(message: object, refs: Ref[]) {
    this.db.prepare("INSERT OR REPLACE INTO dependencies VALUES (?, ?)").run(key(message), JSON.stringify(refs));
  }

  references(message: object): Ref[] | undefined {
    const row = this.db.prepare("SELECT refs FROM dependencies WHERE message = ?").get(key(message));
    return row && JSON.parse(String(row.refs));
  }

  revisions() {
    return this.transaction(active => new Map([...active].map(([id, row]) => [id, row.revision])));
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
      if (id.startsWith("topic:")) return Error("Edit the source Markdown file directly");
      const old = active.get(id);
      if (!old || old.revision !== revision) return Error("Missing or stale record");
      const next = { ...correction, id, kind: old.kind, scope: old.scope };
      validate(next);
      return this.save(next, false);
    });
  }

  forget(id: string, revision: string) {
    this.transaction(active => {
      if (id.startsWith("topic:")) return Error("Edit the source Markdown file directly");
      const old = active.get(id);
      if (!old || old.revision !== revision) return Error("Missing or stale record");
      if (old.kind === "note") unlinkSync(join(this.dir, id + ".md"));
      else this.db.prepare("DELETE FROM records WHERE id = ?").run(id);
      this.sync();
    });
  }
}
