import { createHash } from "node:crypto";
import { isAbsolute, join, resolve } from "node:path";
import { allow, constant, deny, PI_WORKSPACE, defineFacet, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { callerKey, People, RolePersons, SessionAccess, ServerRuntime, admitOwner, openNodeSqliteDatabase } from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { lastingPreference, type Policy, type Grant, type RecallResult, type RecallStatus, memory, permissions, recall, review, reviewWorker, primary } from "./contract.ts";
import { type Entry, type MemoryState, type Snapshot, openMemory } from "./memory.ts";
import { buildReviewPrompt, sanitizeTurns, REVIEW_BATCH_TURNS } from "./review.ts";
import { parsePolicy } from "./policy.ts";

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
  return parsePolicy(raw) ?? { mode: "disabled", scopes: [], providers: [] };
}

function reviewLeaseMs() {
  const value = Number(process.env.RILL_MEMORY_REVIEW_LEASE_MS);
  return Number.isFinite(value) && value >= 0 ? Math.min(Math.floor(value), 3_600_000) : 120_000;
}

function reviewCooldownMs() {
  const value = Number(process.env.RILL_MEMORY_REVIEW_COOLDOWN_MS);
  return Number.isFinite(value) && value >= 0 ? Math.min(Math.floor(value), 3_600_000) : 60_000;
}

async function boundedCall<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T | undefined>(resolve => { timer = setTimeout(() => resolve(undefined), ms); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function cancelReviewSessions(runtime: any, sessions: readonly string[], person: string, ctx: any) {
  await Promise.all(sessions.map(async session => {
    if (!session || !runtime?.currentWorker?.(session)) return;
    try {
      await boundedCall(
        runtime.host.root(async (rootCtx: any) => (await rootCtx.get(reviewWorker, { session: session as any })).cancel({ person }, rootCtx), ctx),
        500,
      );
    } catch {}
  }));
}

export default defineFacet((host, self) => {
  self.contribute(Preferences, [primary]);
  const observed = new Set<string>();
  let epoch = 0;
  const grants = new Map<string, Grant>();
  host.serve(permissions, (_params, principal, _admitted, self) => {
    const { person } = principal as Extract<PiRoamPrincipal, { kind: "person" }>;
    const runtime = self.registry(ServerRuntime);
    return {
      async access({ action, key, scope, id, revision }: any, ctx?: any) {
        if (action === "policy" || action === "configure") {
          const root = memoryRoot();
          if (!root) throw Error("Memory is unavailable");
          const store = await openStore(root, person);
          let running: string[] = [];
          let response: string;
          try {
            if (action === "configure") {
              const next = parsePolicy(scope, true);
              if (!next) throw Error("Invalid memory settings");
              if (next.learning && !next.providers.includes(next.learning.provider)) {
                throw Error("Add the review provider to the allowed providers first");
              }
              epoch++;
              grants.clear();
              if (next.learning) next.learning.since = Date.now();
              await store.policy(JSON.stringify(next));
              await store.reviewManual(null);
              running = await store.reviewRunningSessions();
              epoch++;
              grants.clear();
            }
            response = JSON.stringify({ ...policy(await store.policy()), observed: [...observed] });
          } finally { await store.close(); }
          if (running.length) await cancelReviewSessions(runtime.value, running, person, ctx);
          return response;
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
          if (!topic || !raw || !settings.learning || !settings.providers.includes(settings.learning.provider) ||
              !entry || !Number.isSafeInteger(time) ||
              time <= settings.learning.since || time > Date.now() || !(await store.verify()).ok) {
            return reply("denied", "ineligible");
          }
          const date = new Date(time).toISOString().slice(0, 10);
          const outcome = await store.learn({
            kind: "preference", scope: settings.learning.scopes[0]!, date, text: query,
          }, topic, "conversation:" + session + ":" + entry, raw, () => started === epoch && privateSession(),
          { session, entry, recorded: date, basis: "preference" });
          return reply(outcome === "saved" ? "ok" : outcome === "pending" ? "pending" : "empty", outcome || "ineligible");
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

  async function privateOwner(ctx: any, session: string) {
    const owner = await (await ctx.get(People, {})).owner({}, ctx);
    const roles = await ctx.get(RolePersons, { workspace: PI_WORKSPACE });
    const access = await ctx.get(SessionAccess, { session, callerKey: callerKey({ kind: "person", ...owner }) });
    const ok = roles.persons.value.length === 1 && roles.persons.value[0] === owner.person && access.answer.value !== null;
    return ok ? owner : undefined;
  }

  host.serve(review, (_params, _principal, { session }) => ({
    async resolve({ person, operation, data }, ctx) {
      const root = memoryRoot();
      if (!root) return JSON.stringify({ status: "denied", error: "no_root" });
      if (!person || !operation || typeof data !== "string" || data.length > 200000) {
        return JSON.stringify({ status: "denied", error: "bad_request" });
      }
      const owner = await privateOwner(ctx, session);
      if (!owner || owner.person !== person) return JSON.stringify({ status: "denied", error: "private_session" });
      let body: Record<string, unknown> = {};
      if (data.trim()) {
        try { body = JSON.parse(data); } catch { return JSON.stringify({ status: "denied", error: "bad_request" }); }
        if (!body || typeof body !== "object" || Array.isArray(body)) return JSON.stringify({ status: "denied", error: "bad_request" });
      }
      let store: Store;
      try { store = await openStore(root, person); }
      catch (error) { return JSON.stringify({ status: "blocked", error: "store", message: String(error) }); }
      try {
        const raw = await store.policy();
        const settings = policy(raw);
        const learning = settings.learning;
        const enabled = !!raw && !!learning && settings.providers.includes(learning.provider);
        if (operation === "config") {
          const verification = await store.verify();
          const manual = await store.reviewManual();
          return JSON.stringify({
            enabled: enabled && verification.ok,
            manualPending: manual !== undefined,
            ...(verification.ok ? {} : { reason: "blocked", message: verification.problem }),
            ...(enabled ? {} : { reason: raw && learning ? "unauthorized_provider" : "disabled" }),
          });
        }
        if (operation === "offer") {
          if (!enabled) return JSON.stringify({ due: false, reason: raw && learning ? "unauthorized_provider" : "disabled" });
          const verification = await store.verify();
          if (!verification.ok) return JSON.stringify({ due: false, reason: "blocked" });
          if (!learning) return JSON.stringify({ due: false, reason: "disabled" });
          const result = await store.reviewOffer({
            session, since: learning.since, turns: sanitizeTurns(body.turns), batch: REVIEW_BATCH_TURNS,
            cooldownMs: reviewCooldownMs(), leaseMs: reviewLeaseMs(), now: Date.now(),
          });
          return JSON.stringify(result);
        }
        if (operation === "claim") {
          if (!enabled || !learning || !raw) {
            return JSON.stringify({ run: null, reason: raw && learning ? "unauthorized_provider" : "disabled" });
          }
          const verification = await store.verify();
          if (!verification.ok) return JSON.stringify({ run: null, reason: "blocked", message: verification.problem });
          const result = await store.reviewClaim({
            session, owner: person, policyDigest: createHash("sha256").update(raw).digest("hex"),
            provider: learning.provider, model: learning.model, scopes: learning.scopes, save: learning.save,
            since: learning.since, turns: sanitizeTurns(body.turns), batch: REVIEW_BATCH_TURNS,
            cooldownMs: reviewCooldownMs(), leaseMs: reviewLeaseMs(), now: Date.now(),
          });
          if (!result.run || !result.turns || !result.existing) return JSON.stringify({ run: null, reason: result.reason });
          return JSON.stringify({
            run: { id: result.run.id, provider: result.run.provider, model: result.run.model, scopes: learning.scopes, save: learning.save },
            prompt: buildReviewPrompt(result.turns, result.existing, learning.scopes),
            turns: result.turns.length,
          });
        }
        if (operation === "authorize") {
          const runId = typeof body.runId === "string" && body.runId.length <= 100 ? body.runId : "";
          if (!runId) return JSON.stringify({ ok: false, reason: "bad_request" });
          const currentOwner = await privateOwner(ctx, session);
          if (!currentOwner || currentOwner.person !== person) return JSON.stringify({ ok: false, reason: "private_session" });
          const result = await store.reviewAuthorize({ runId, session, owner: person, leaseMs: reviewLeaseMs(), now: Date.now() });
          return JSON.stringify(result);
        }
        if (operation === "finish") {
          const runId = typeof body.runId === "string" && body.runId.length <= 100 ? body.runId : "";
          const status = ["ok", "error", "cancelled", "timeout"].includes(body.status as string) ? body.status as "ok" | "error" | "cancelled" | "timeout" : undefined;
          if (!runId || !status) return JSON.stringify({ status: "rejected", error: "bad_request" });
          const overlong = typeof body.rawOutput === "string" && body.rawOutput.length > 200000;
          const rawOutput = typeof body.rawOutput === "string" && !overlong ? body.rawOutput : "";
          const currentOwner = await privateOwner(ctx, session);
          const allowed = enabled && currentOwner?.person === person;
          const digest = raw ? createHash("sha256").update(raw).digest("hex") : "";
          const usage = body.usage && typeof body.usage === "object" && !Array.isArray(body.usage) ? body.usage as Record<string, unknown> : {};
          const result = await store.reviewCommit({
            runId, session, owner: person, policyDigest: digest, allowed, status: overlong ? "error" : status,
            errorCode: overlong ? "output_too_large" : typeof body.errorCode === "string" ? body.errorCode.slice(0, 80) : undefined,
            rawOutput, rawVerification: typeof body.rawVerification === "string" ? body.rawVerification : undefined,
            usage, durationMs: body.durationMs, leaseMs: reviewLeaseMs(), now: Date.now(),
            stillAuthorized: async () => {
              const latest = await privateOwner(ctx, session);
              return latest?.person === person;
            },
          });
          return JSON.stringify(result);
        }
        return JSON.stringify({ status: "denied", error: "unsupported_operation" });
      } finally { await store.close(); }
    },
  }), { admit: (_params, principal) => constant(principal.kind === "worker" ?
    allow({ session: principal.session }) : deny("Session workers only")) });

  host.serve(memory, (_params, principal, _admitted, self) => {
    const { person } = principal as Extract<PiRoamPrincipal, { kind: "person" }>;
    const owner = createHash("sha256").update(person).digest("hex");
    const runtime = self.registry(ServerRuntime);
    return {
      async manage({ action, kind, scope, date, text, id, revision, version, session }, ctx) {
        const root = memoryRoot();
        if (!root) throw Error("Memory directory unavailable");
        const store = await openMemory(join(root, owner), openNodeSqliteDatabase);
        try {
          if (action === "review-now") {
            const raw = await store.policy();
            const settings = policy(raw);
            const learning = settings.learning;
            if (!raw || !learning || !settings.providers.includes(learning.provider)) {
              throw Error("Enable automatic learning and allow its provider before running a review.");
            }
            if (!session) throw Error("Open a private chat session before running a review.");
            const sessionOwner = await privateOwner(ctx, session);
            if (!sessionOwner || sessionOwner.person !== person) throw Error("Review requires the owner's private session.");
            const verification = await store.verify();
            if (!verification.ok) throw Error(verification.problem);
            await store.reviewManual({ at: Date.now(), session });
            try {
              const result = await runtime.value.host.root(async (rootCtx: any) =>
                (await rootCtx.get(reviewWorker, { session: session as any })).trigger({ person }, rootCtx), ctx);
              return JSON.stringify({ requested: true, result });
            } catch (error) {
              await store.reviewManual(null);
              throw Error("Could not start a review for this session. Open the session and try again.");
            }
          }
          if (action === "approve" || action === "dismiss") {
            const verification = await store.verify();
            if (!verification.ok) throw Error(verification.problem);
            const result = action === "approve" ? await store.approveCandidate(id) : await store.dismissCandidate(id);
            for (const grant of grants.values()) if (grant.person === person) delete grant.proposal;
            return JSON.stringify(result ?? { status: "dismissed" });
          }
          if (action === "restore" || action === "review") {
            epoch++;
            grants.clear();
            await store.policy(JSON.stringify(policy()));
            await store.reviewManual(null);
            epoch++;
            grants.clear();
            const running = await store.reviewRunningSessions();
            if (running.length) await cancelReviewSessions(runtime.value, running, person, ctx);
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
            return JSON.stringify({
              verification,
              state: verification.ok ? await store.state() : undefined,
              review: await store.reviewStatus(),
            });
          }
          return JSON.stringify(action === "export" ? await store.snapshot() : await store.list());
        } finally { await store.close(); }
      },
    };
  }, { admit: admitOwner });
});
