import { createHash } from "node:crypto";
import { isAbsolute, join } from "node:path";
import { allow, constant, deny, PI_WORKSPACE, defineFacet, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { callerKey, People, RolePersons, SessionAccess, admitOwner, openNodeSqliteDatabase } from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { type Grant, memory, permissions, recall, primary } from "./contract.ts";
import { openMemory } from "./memory.ts";

export default defineFacet((host, self) => {
  self.contribute(Preferences, [primary]);
  const grants = new Map<string, Grant>();
  host.serve(permissions, (_params, principal) => {
    const { person } = principal as Extract<PiRoamPrincipal, { kind: "person" }>;
    return {
      async access({ action, key, scope, id, revision }) {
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
      const root = process.env.RILL_MEMORY_ROOT;
      if (!root || !provider || !person) return "Access denied";
      const key = JSON.stringify([person, session, provider]);
      const grant = grants.get(key);
      if (operation === "core" && !grant?.core) return "";
      const owner = await (await ctx.get(People, {})).owner({}, ctx);
      if (owner.person !== person) return "Owner only";
      const roles = await ctx.get(RolePersons, { workspace: PI_WORKSPACE });
      const access = await ctx.get(SessionAccess, { session, callerKey: callerKey({ kind: "person", ...owner }) });
      const privateSession = () => roles.persons.value.length === 1 && roles.persons.value[0] === person && access.answer.value !== null;
      if (!privateSession()) return "Private owner session required";
      if (!grant?.scope) {
        if (!grant) grants.set(key, { session, provider, person, scope: "" });
        return "Ask the owner to refresh Memory and approve this session, provider and scope.";
      }
      const scope = grant.scope;
      const store = await openMemory(join(root, createHash("sha256").update(person).digest("hex")), openNodeSqliteDatabase);
      try {
        if (operation === "core") {
          const core = grant.core;
          if (!core) return "";
          const preference = (await store.catalog(scope)).find(row => row.id === core.id && row.kind === "preference");
          if (!preference) return "";
          const entry = await store.byId(scope, core.id);
          return privateSession() && grants.get(key) === grant && grant.core === core &&
            entry?.revision === core.revision && Buffer.byteLength(entry.text) <= 256 ? entry.text : "";
        }
        if (["remember", "correct", "forget"].includes(operation)) {
          const [id, ...parts] = query.split("|");
          const text = operation === "remember" ? query : parts.join("|");
          const entry = operation === "remember" ? undefined : await store.byId(scope, id!);
          if (operation !== "remember" && !entry) return "Record unavailable";
          if (text.length > 2000 || !privateSession() || grants.get(key) !== grant) return "Request rejected";
          grant.proposal = { action: operation, text, id: entry?.id ?? "", revision: entry?.revision ?? "", turn };
          return "Pending only. Tell the owner to open Memory, refresh, review and confirm. No record has changed.";
        }
        const exact = operation === "read" ? await store.byId(scope, query.trim()) : undefined;
        const rows = operation === "catalog" ? (await store.catalog(scope)).slice(0, 12) :
          operation === "read" ? (exact ? [exact] : []) : await store.search(scope, query.split("|"));
        const evidence = rows.map(row => ({
          id: row.id, kind: row.kind, date: row.date, source: row.source.split("/").pop(),
          ...("text" in row ? { text: row.text } : {}),
        }));
        if (!privateSession() || grants.get(key) !== grant) return "Access withdrawn";
        const result = JSON.stringify(evidence);
        return result.length <= 4000 ? result : "The matched records are too long. Ask the owner for shorter notes.";
      } finally { await store.close(); }
    },
  }), { admit: (_params, principal) => constant(principal.kind === "worker" ?
    allow({ session: principal.session }) : deny("Session workers only")) });

  host.serve(memory, (_params, principal) => {
    const { person } = principal as Extract<PiRoamPrincipal, { kind: "person" }>;
    const owner = createHash("sha256").update(person).digest("hex");
    return {
      async manage({ action, kind, scope, date, text, id, revision, version }) {
        const root = process.env.RILL_MEMORY_ROOT;
        if (!root || !isAbsolute(root)) throw Error("Memory directory unavailable");
        const store = await openMemory(join(root, owner), openNodeSqliteDatabase);
        try {
          if (action === "save") await store.remember({ kind, scope, date, text });
          if (action === "link" || action === "import") {
            if (!isAbsolute(text) || text.split("/").includes(".pi") || !/\.md$/i.test(text)) {
              throw Error("Choose an absolute Markdown path");
            }
            await store.fromFile({ kind, scope, date }, text, action);
          }
          if (action === "forget" || action === "correct") {
            const entry = (await store.list()).find(item => item.id === id);
            if (!entry || entry.version !== Number(version) || entry.revision !== revision) throw Error("Reload changed records");
            if (action === "forget") await store.forget(entry);
            else await store.correct(entry, text);
          }
          if (action === "forget" || action === "correct" || action === "save") {
            for (const grant of grants.values()) if (grant.person === person) delete grant.proposal;
          }
          return JSON.stringify(action === "export" ? await store.snapshot() : await store.list());
        } finally { await store.close(); }
      },
    };
  }, { admit: admitOwner });
});
