import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { terms, alternatives, identityQuestion, metadata } from "./discovery.ts";
import { topics } from "./topics.ts";
import { balanceQuery, balances } from "./balance.ts";

export interface RecordInput {
  file?: string;
  title?: string;
  headingLines?: number;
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

// Managed notes occupy a small, dedicated directory. Never follow a note outside it.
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

  overview(offset = 0, limit = 10, budget = 1600) {
    return this.transaction(active => {
      const scopes = new Map<string, number>();
      const directories = new Map<string, number>();
      const files = new Map<string, { file: string; title?: string; count: number }>();
      for (const row of active.values()) {
        scopes.set(row.scope, (scopes.get(row.scope) ?? 0) + 1);
        const file = row.file ?? (row.kind === "note" ? row.id + ".md" : undefined);
        if (!file) continue;
        if (file.includes("/")) {
          const directory = file.slice(0, file.lastIndexOf("/"));
          directories.set(directory, (directories.get(directory) ?? 0) + 1);
        }
        const item = files.get(file) ?? { file, title: row.title?.slice(0, 64), count: 0 };
        item.count++;
        files.set(file, item);
      }
      const entries = [
        ...Array.from(scopes, ([scope, count]) => ({ scope, count })),
        ...Array.from(directories, ([directory, count]) => ({ directory, count })),
        ...files.values(),
      ];
      const page = { library: !!this.library, total: active.size, files: files.size,
        scopes: scopes.size, entries: [] as typeof entries, next: offset as number | null };
      for (const entry of entries.slice(offset, offset + Math.min(limit, 20))) {
        page.entries.push(entry);
        if (Buffer.byteLength(JSON.stringify(page)) > budget - 8) {
          page.entries.pop();
          break;
        }
      }
      if (offset < entries.length && !page.entries.length) throw Error("Directory entry exceeds the remaining budget");
      const next = offset + page.entries.length;
      page.next = next < entries.length ? next : null;
      return { page, ref: { id: "@catalog", revision: key([...active.values()].map(r => r.revision)) } };
    });
  }

  read(id?: string, file?: string, offset = 0) {
    return this.transaction(active => {
      if (id) return active.has(id) ? [active.get(id)!] : [];
      return [...active.values()].filter(r => file && (r.file === file ||
        (!r.file && r.kind === "note" && r.id + ".md" === file))).slice(offset, offset + 1);
    });
  }

  recall(scope: string | undefined, query: string, automatic = false): Memory[] {
    if (!query.trim() || query.length > 160) throw Error("Use short search terms");
    const balance = balanceQuery(query);
    if (identityQuestion.test(query)) query = "姓名";
    const literal = query.trim().toLowerCase().split(/\s+/);
    const words = automatic || /我的|我以前|我有|[?？]|\b(?:what|where)\b/i.test(query) ? terms(query) : literal;
    return this.transaction(active => {
      if (balance) {
        const rows = balances(active.values(), scope, balance.day);
        // A literal tool search can still find an undated note for editing.
        if (rows.length || automatic || balance.day) return rows;
      }
      if (!words.length || words.length > 12) return [];
      const candidates = new Set<string>();
      for (const word of new Set(words.flatMap(alternatives))) {
        const long = [...word].length >= 3;
        const sql = long ? "search MATCH ?" : "instr(lower(body), ?) > 0";
        const arg = long ? '"' + word.replaceAll('"', '""') + '"' : word;
        for (const hit of this.db.prepare("SELECT id FROM search WHERE " + sql).all(arg)) candidates.add(String(hit.id));
      }
      const scored = [];
      for (const id of candidates) {
        const row = active.get(id);
        if (!row || (scope !== undefined && scope !== row.scope)) continue;
        const text = row.text.toLowerCase();
        const body = automatic ? text : searchable(row).toLowerCase();
        const matches = (w: string) => (automatic || row.file) && /^[a-z][a-z0-9]*$/.test(w)
          ? new RegExp("\\b" + w + "\\b").test(text) : body.includes(w);
        const exact = words.filter(matches).length;
        const hits = words.filter(w => alternatives(w).some(matches)).length;
        if (!hits || hits < Math.max(1, words.length - 1)) continue;
        if (hits < words.length && (words.length < 3 || words.some(w => /^[a-z]/.test(w) && !matches(w)))) continue;
        const score = hits * 20 + exact * 3 + words.filter(w => text.includes(w)).length - (metadata(row) ? 1000 : 0);
        scored.push({ row, score });
      }
      scored.sort((a, b) => b.score - a.score);
      return scored.filter(x => x.score >= scored[0].score - 5).slice(0, 5).map(x => x.row);
    });
  }

  automatic(prompt: string) {
    if (!prompt.trim() || prompt.length > 160) return [];
    if (/^(请)?(更正|忘记|删除|记住|update|forget|remember)/i.test(prompt)) return [];
    if (/^(你好|谢谢|hello|hi|thanks)[!！。 ]*$/i.test(prompt)) return [];
    return this.recall(undefined, prompt, true).filter(r => !metadata(r)).slice(0, 2).map(row => excerpt(row, terms(prompt).join(" ")));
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
    return this.transaction(active => {
      const revisions = new Map([...active].map(([id, row]) => [id, row.revision]));
      revisions.set("@catalog", key([...revisions.values()]));
      return revisions;
    });
  }

  current(refs: Pick<Memory, "id" | "revision">[]) {
    const revisions = this.revisions();
    return refs.every(r => revisions.get(r.id) === r.revision);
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
