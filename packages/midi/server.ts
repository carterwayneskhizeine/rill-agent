import { createHash } from "node:crypto";
import { isAbsolute, join, resolve } from "node:path";
import { allow, constant, deny, PI_WORKSPACE, defineFacet, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { callerKey, People, RolePersons, SessionAccess, admitOwner, openNodeSqliteDatabase } from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { lastingPreference, type Policy, type Grant, type RecallResult, type RecallStatus, memory, permissions, recall, primary } from "./contract.ts";
import { type Entry, type MemoryState, type Snapshot, openMemory } from "./memory.ts";

type Store = Awaited<ReturnType<typeof openMemory>>;

function memoryRoot() {
  const configured = process.env.RILL_MEMORY_ROOT;
  if (configured) return isAbsolute(configured) ? resolve(configured) : undefined;
  const home = process.env.HOME;
  if (!home) return undefined;
  const root = join(resolve(home), ".rill", "memory");
  return root.split("/").includes(".pi") ? undefined : root;
}

function ownerDirectory(root: string, person: string) {
  return join(root, createHash("sha256").update(person).digest("hex"));
}

function stateOf(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 24);
}

function rowsState(rows: Pick<Entry, "id" | "version" | "revision">[], unavailable: string[] = []) {
  return [
    ...rows.map(row => [row.id, row.version, row.revision]).sort((a, b) => String(a[0]) < String(b[0]) ? -1 : 1),
    ...unavailable.map(id => ["unavailable", id]).sort(),
  ];
}

function sourceName(source: string) {
  return source === "owner" ? "owner" : source.split("/").pop() || source;
}

function evidence(rows: Pick<Entry, "id" | "kind" | "date" | "source" | "text">[]) {
  return rows.map(row => ({ id: row.id, kind: row.kind, date: row.date, source: sourceName(row.source), text: row.text }));
}

function reply(status: RecallStatus, stateKey: unknown, extra: Partial<RecallResult> = {}): string {
  return JSON.stringify({ status, state: stateOf([status, stateKey]), ...extra } satisfies RecallResult);
}

async function openStore(root: string, person: string): Promise<Store> {
  return await openMemory(ownerDirectory(root, person), openNodeSqliteDatabase);
}

function policy(raw?: string): Policy {
  if (raw === undefined) return { mode: "all", scopes: [], providers: [] };
  try {
    const p = JSON.parse(raw);
    const valid = (list: unknown) => Array.isArray(list) && list.length <= 32 &&
      list.every(item => typeof item === "string" && item.length <= 128 && item.trim() && item === item.trim());
    if (["all", "ask", "disabled"].includes(p.mode) && valid(p.scopes) && valid(p.providers) &&
        (!p.core || (typeof p.core.id === "string" && typeof p.core.revision === "string"))) {
      return { mode: p.mode, scopes: p.scopes, providers: p.providers, core: p.core,
        learning: p.learning && valid([p.learning.scope]) && Number.isSafeInteger(p.learning.since) && p.learning.since > 0
          ? { scope: p.learning.scope, since: p.learning.since } : undefined };
    }
  } catch {}
  return { mode: "disabled", scopes: [], providers: [] };
}

export default defineFacet((host, self) => {
  self.contribute(Preferences, [primary]);
  const observed = new Set<string>();
  let epoch = 0;
  const grants = new Map<string, Grant>();
  host.serve(permissions, (_params, principal) => {
    const { person } = principal as Extract<PiRoamPrincipal, { kind: "person" }>;
    return {
      async access({ action, key, scope, id, revision }) {
        if (action === "policy" || action === "configure") {
          const root = memoryRoot();
          if (!root) throw Error("Memory is unavailable");
          const store = await openStore(root, person);
          try {
            if (action === "configure") {
              epoch++;
              grants.clear();
              const next = policy(scope);
              if (next.learning) next.learning.since = Date.now();
              await store.policy(JSON.stringify(next));
              epoch++;
              grants.clear();
            }
            return JSON.stringify({ ...policy(await store.policy()), observed: [...observed] });
          } finally { await store.close(); }
        }
        const grant = grants.get(key);
        if (grant?.person === person) {
          if (action === "remove") grants.delete(key);
          if (action === "allow" && scope.trim()) grants.set(key, { session: grant.session, provider: grant.provider, person, scope });
          if (action === "dismiss") delete grant.proposal;
          if (action === "core") grant.core = id ? { id, revision } : undefined;
        }
        return JSON.stringify([...grants].filter(([, item]) => item.person === person));
      },
    };
  }, { admit: admitOwner });

  host.serve(recall, (_params, _principal, { session }) => ({
    async resolve({ person, provider, operation, query, turn }, ctx) {
      const root = memoryRoot();
      if (!root) return reply("denied", "no-root", { message: "Memory is not configured." });
      if (!provider || !person) return reply("denied", "bad-request", { message: "Access denied" });
      const key = JSON.stringify([person, session, provider]);
      const started = epoch;
      const owner = await (await ctx.get(People, {})).owner({}, ctx);
      if (owner.person !== person) return reply("denied", "owner", { message: "Owner only" });
      const roles = await ctx.get(RolePersons, { workspace: PI_WORKSPACE });
      const access = await ctx.get(SessionAccess, { session, callerKey: callerKey({ kind: "person", ...owner }) });
      const privateSession = () => roles.persons.value.length === 1 && roles.persons.value[0] === person && access.answer.value !== null;
      if (!privateSession()) return reply("denied", "private-session", { message: "Private owner session required" });
      let store: Store;
      try { store = await openStore(root, person); }
      catch (error) { return reply("blocked", ["store", String(error)], { message: "Memory storage is unavailable pending owner review." }); }
      try {
        const raw = await store.policy();
        const settings = policy(raw);
        if (operation === "learn") {
          const topic = query.length <= 100 && lastingPreference(query);
          const [entry, timestamp] = turn.split(":");
          const time = Number(timestamp);
          if (!topic || !raw || !settings.learning || !entry || !Number.isSafeInteger(time) ||
              time <= settings.learning.since || time > Date.now() || !(await store.verify()).ok) {
            return reply("denied", "ineligible");
          }
          const saved = await store.learn({
            kind: "preference", scope: settings.learning.scope, date: new Date(time).toISOString().slice(0, 10), text: query,
          }, topic, "conversation:" + session + ":" + entry, raw, () => started === epoch && privateSession());
          return reply(saved ? "ok" : "empty", "learning");
        }
        if (operation === "access" && observed.size < 64) observed.add(provider);
        const shared = settings.mode === "all";
        const grant = shared ? {
          session, person, provider, scope: settings.scopes[0] ?? "", core: settings.core,
          proposal: grants.get(key)?.proposal,
        } : grants.get(key);
        if (started !== epoch || settings.mode === "disabled" ||
            (shared && (!settings.providers.includes(provider) || !settings.scopes.length))) {
          return reply("denied", "policy", { message: "Check scopes and providers in Memory settings." });
        }
        if (!grant?.scope) {
          if (!grant) grants.set(key, { session, provider, person, scope: "" });
          return reply("denied", "no-grant", { message: "Ask the owner to refresh Memory and approve this session, provider and scope." });
        }
        const scope = shared ? settings.scopes : grant.scope;
        const propose = ["propose:remember", "propose:correct", "propose:forget"].includes(operation);
        if (propose) operation = operation.slice("propose:".length);
        if (!["access", "core", "search", "catalog", "read", "remember", "correct", "forget"].includes(operation)) {
          return reply("denied", ["operation", operation], { message: "Unsupported memory operation" });
        }
        if (query.length > 2000) return reply("denied", "query-length", { message: "Request rejected" });
        const verification = await store.verify();
        if (!verification.ok) {
          return reply("blocked", ["verify", verification.problem], { message: `Memory requires owner review: ${verification.problem}` });
        }
        const stillAllowed = () => privateSession() && started === epoch && (shared || (grants.get(key) === grant && grant.scope === scope && grant.person === person));
        if (operation === "access") {
          return stillAllowed() ? reply("ok", ["access", scope]) : reply("denied", ["access-withdrawn"], { message: "Access withdrawn" });
        }
        if (operation === "core") {
          const core = grant.core;
          if (!core) return reply("ok", ["core", ""], { core: "" });
          const preference = (await store.catalog(scope)).find(row => row.id === core.id && row.kind === "preference");
          if (!preference) return reply("ok", ["core", "missing", core.id], { core: "" });
          const found = await store.entry(scope, core.id);
          if (found.status !== "ok" || found.entry.kind !== "preference" || found.entry.revision !== core.revision ||
              Buffer.byteLength(found.entry.text) > 256 || !stillAllowed()) {
            return reply("ok", ["core", "unavailable", core.id], { core: "" });
          }
          return reply("ok", ["core", found.entry.id, found.entry.version, found.entry.revision], { core: found.entry.text });
        }
        if (["remember", "correct", "forget"].includes(operation)) {
          const [id, ...parts] = query.split("|");
          const text = operation === "remember" ? query : parts.join("|");
          let entry: Entry | undefined;
          if (operation !== "remember") {
            const found = await store.entry(scope, id!);
            if (found.status === "missing") return reply("missing", ["proposal", operation, found.id], { message: "Record source unavailable" });
            if (found.status === "empty") return reply("empty", ["proposal", operation, id ?? ""], { message: "Record unavailable" });
            entry = found.entry;
          }
          if (text.length > 2000 || !stillAllowed()) return reply("denied", "proposal-rejected", { message: "Request rejected" });
          const revision = entry?.revision ?? "";
          const target = entry?.id ?? "";
          if (propose && turn) {
            if (shared) grants.set(key, grant);
            grant.proposal = { action: operation, text, id: target, revision, turn };
          } else {
            const pending = grant.proposal;
            if (!pending || pending.turn !== turn || pending.action !== operation || pending.text !== text ||
                pending.id !== target || pending.revision !== revision) {
              return reply("empty", "expired-proposal", { message: "This proposal is no longer pending." });
            }
          }
          return reply("pending", ["proposal", operation, entry?.id ?? "", entry?.revision ?? ""], {
            message: "Pending only. Tell the owner to open Memory, refresh, review and confirm. No record has changed.",
          });
        }
        if (operation === "read") {
          const found = await store.entry(scope, query.trim());
          if (!stillAllowed()) return reply("denied", "withdrawn", { message: "Access withdrawn" });
          if (found.status === "empty") {
            return reply("empty", ["read-empty", query.trim()], { message: "No record with that ID is in the approved scope." });
          }
          if (found.status === "missing") {
            return reply("missing", ["read-missing", found.id], { message: "The record exists, but its authorized source is missing or unreadable." });
          }
          const [row] = [found.entry];
          const output = evidence([row]);
          if (JSON.stringify(output).length > 4000) {
            return reply("too_large", rowsState([row]), { message: "The matched record is too long. Ask the owner for shorter notes." });
          }
          return reply("ok", rowsState([row]), { records: output });
        }
        if (operation === "catalog") {
          const rows = (await store.catalog(scope)).slice(0, 12);
          if (!stillAllowed()) return reply("denied", "withdrawn", { message: "Access withdrawn" });
          return reply(rows.length ? "ok" : "empty", rowsState(rows), {
            records: rows.map(row => ({ id: row.id, kind: row.kind, date: row.date, source: sourceName(row.source) })),
            ...(rows.length ? { message: "Topics and record metadata only. Open a record by ID for its passage." } : { message: "No authorized records in this scope." }),
          });
        }
        const terms = query.split("|");
        const { hits, unavailable } = await store.search(scope, terms);
        if (!stillAllowed()) return reply("denied", "withdrawn", { message: "Access withdrawn" });
        const status: RecallStatus = hits.length === 0
          ? (unavailable.length ? "missing" : "empty")
          : (unavailable.length ? "partial" : "ok");
        const output = evidence(hits);
        if (JSON.stringify(output).length > 4000) {
          return reply("too_large", rowsState(hits, unavailable), { message: "The matched records are too long. Ask the owner for shorter notes." });
        }
        const message = status === "empty"
          ? "No matching authorized record in the approved scope. This search miss does not prove the collection is empty."
          : status === "missing"
            ? "One or more authorized sources are missing or unreadable, and no matching available record was found."
            : status === "partial"
              ? "Some authorized sources are missing or unreadable; the listed records are still available."
              : undefined;
        return reply(status, rowsState(hits, unavailable), {
          records: output,
          ...(unavailable.length ? { unavailable } : {}),
          ...(message ? { message } : {}),
        });
      } finally { await store.close(); }
    },
  }), { admit: (_params, principal) => constant(principal.kind === "worker" ?
    allow({ session: principal.session }) : deny("Session workers only")) });

  host.serve(memory, (_params, principal) => {
    const { person } = principal as Extract<PiRoamPrincipal, { kind: "person" }>;
    const owner = createHash("sha256").update(person).digest("hex");
    return {
      async manage({ action, kind, scope, date, text, id, revision, version }) {
        const root = memoryRoot();
        if (!root) throw Error("Memory directory unavailable");
        const store = await openMemory(join(root, owner), openNodeSqliteDatabase);
        try {
          if (action === "restore" || action === "review") {
            epoch++;
            grants.clear();
            await store.policy(JSON.stringify(policy()));
            epoch++;
            grants.clear();
          }
          if (action === "save") await store.remember({ kind, scope, date, text });
          if (action === "link" || action === "import") {
            if (!isAbsolute(text) || text.split("/").includes(".pi") || !/\.md$/i.test(text)) {
              throw Error("Choose an absolute Markdown path");
            }
            await store.fromFile({ kind, scope, date }, text, action);
          }
          if (action === "forget" || action === "correct") {
            const entry = (await store.list()).find(item =>
              item.id === id && item.version === Number(version) && item.revision === revision);
            if (!entry) throw Error("Reload changed records");
            if (action === "forget") await store.forget(entry);
            else {
              if (entry.unavailable) throw Error("Source unavailable");
              await store.correct(entry, text);
            }
          }
          if (action === "forget" || action === "correct" || action === "save" || action === "restore" || action === "review") {
            for (const grant of grants.values()) if (grant.person === person) delete grant.proposal;
          }
          if (action === "restore") {
            try {
              let parsed: { snapshot?: Snapshot; latest?: MemoryState };
              try { parsed = JSON.parse(text) as { snapshot?: Snapshot; latest?: MemoryState }; }
              catch { throw Error("Restore needs a backup JSON and an independent latest state JSON"); }
              if (!parsed || typeof parsed !== "object" || !parsed.snapshot) throw Error("Restore needs a backup JSON");
              return JSON.stringify(await store.restore(parsed.snapshot, parsed.latest));
            } finally {
              for (const [key, grant] of grants) if (grant.person === person) grants.delete(key);
            }
          }
          if (action === "review") {
            try { return JSON.stringify(await store.confirmReview()); }
            finally { for (const [key, grant] of grants) if (grant.person === person) grants.delete(key); }
          }
          if (action === "state") return JSON.stringify(await store.state());
          if (action === "status") {
            const verification = await store.verify();
            return JSON.stringify({ verification, state: verification.ok ? await store.state() : undefined });
          }
          return JSON.stringify(action === "export" ? await store.snapshot() : await store.list());
        } finally { await store.close(); }
      },
    };
  }, { admit: admitOwner });
});
