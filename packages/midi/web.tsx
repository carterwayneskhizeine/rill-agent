import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import { defineFacet, sessionOf } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction, useHeld, useLinks } from "@earendil-works/pi-roam/v1/web";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { composerPart, type ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import type { Entry } from "./memory.ts";
import { type Policy, type Grant, memory, permissions, primary } from "./contract.ts";
import { CORE_RECORD_LIMIT, CORE_TOKEN_LIMIT } from "./policy.ts";
import { midi } from "./plugin.ts";
import { logo } from "./logo.ts";

type Kind = "note" | "fact" | "plan" | "event" | "preference" | "lesson";
type Operation = "list" | "save" | "correct" | "forget" | "link" | "import" | "export" | "state" | "status" | "restore" | "review" | "review-now" | "approve" | "dismiss";
type ReviewCandidate = {
  id: string; createdAt: number; kind: string; scope: string; date: string; text: string; quote: string;
  basis: string; sourceSession: string; sourceEntry: string; status: string; reason?: string;
  existing?: { id: string; version: number; revision: string; text: string };
  targets?: { id: string; version: number; revision: string; text: string }[];
};
type ReviewRun = {
  id: string; started: number; finished?: number; status: string; provider: string; model: string; turns: number;
  input: number; output: number; cacheRead: number; cacheWrite: number; duration: number;
  saved: number; pending: number; rejected: number; duplicates: number; error?: string;
};
type ReviewReport = {
  pendingCandidates: ReviewCandidate[]; recentChanges?: ReviewCandidate[]; recentRuns: ReviewRun[]; manualPending: boolean; failureAt?: number;
  totals: { runs: number; input: number; output: number; cacheRead: number; cacheWrite: number; duration: number; saved: number; pending: number; rejected: number; duplicates: number };
};
type StatusReport = { verification: { ok: boolean; problem?: string }; state?: { generation: number; records: unknown[]; excluded: { id: string }[] }; review?: ReviewReport };
type RestoreReport = { restored: string[]; skipped: { id: string; reason: string }[]; generation: number };

function MemoryDiff({ candidate }: { candidate: ReviewCandidate }) {
  const targets = candidate.targets ?? (candidate.existing ? [candidate.existing] : []);
  return <dl>
    <dt>Before</dt>
    {targets.map((target, index) => <dd key={target.id}>
      <del>{target.text}</del> · {target.id} v{target.version}{index > 0 ? " · merged into first record" : ""}
    </dd>)}
    {!targets.length && <dd>No existing record</dd>}
    <dt>{candidate.status === "saved" ? "Saved" : "After approval"}</dt>
    <dd><ins>{candidate.text}</ins></dd>
  </dl>;
}

function MemoryPanel({ session }: { session?: string }) {
  const hold = useHeld(memory, {}, []);
  const access = useHeld(permissions, {}, []);
  const [policy, setPolicy] = useState<(Policy & { observed: string[];
    corePreview?: { prompt: string; skipped: string[]; budget: number; used: number } }) | null>(null);
  function saveSettings() {
    if (!policy || access.kind !== "ready") return;
    action.run(async ctx => {
      setPolicy(JSON.parse(await access.held.plain.access({
        action: "configure", key: "", scope: JSON.stringify(policy), id: "", revision: "",
      }, ctx)));
      setGrants([]);
    });
  }
  const [grants, setGrants] = useState<[string, Grant][]>([]);
  function change(key: string, actionName: "allow" | "remove" | "core" | "dismiss", row?: Entry) {
    if (access.kind !== "ready") return;
    action.run(async ctx => setGrants(JSON.parse(await access.held.plain.access({ action: actionName, key, scope, id: row?.id ?? "", revision: row?.revision ?? "" }, ctx))));
  }
  const action = useAction();
  const [rows, setRows] = useState<Entry[]>([]);
  const [topic, setTopic] = useState("");
  const topics = [...new Set(rows.map(row => row.scope))].sort();
  const [status, setStatus] = useState<StatusReport | null>(null);
  const [report, setReport] = useState<string>("");
  const [backup, setBackup] = useState("");
  const [latest, setLatest] = useState("");
  const [scope, setScope] = useState("Personal");
  const [kind, setKind] = useState<Kind>("note");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<Entry | null>(null);
  function refresh(operation: Operation, entry?: Entry) {
    return action.run(async ctx => {
      if (hold.kind !== "ready") return;
      if (access.kind === "ready" && operation === "list") {
        setPolicy(JSON.parse(await access.held.plain.access({ action: "policy", key: "", scope: "", id: "", revision: "" }, ctx)));
      }
      if (access.kind === "ready") setGrants(JSON.parse(await access.held.plain.access({ action: "list", key: "", scope: "", id: "", revision: "" }, ctx)));
      const ref = hold.held.plain;
      const base = { kind, scope, date, text, id: entry?.id ?? "", revision: entry?.revision ?? "", version: String(entry?.version ?? 0), session: session ?? "" };
      if (operation === "status") {
        setStatus(JSON.parse(await ref.manage({ ...base, action: "status" }, ctx)) as StatusReport);
        return;
      }
      if (operation === "restore") {
        if (!backup.trim()) throw Error("Choose a backup JSON file first");
        let snapshot: unknown;
        try { snapshot = JSON.parse(backup); } catch { throw Error("The backup file is not valid JSON"); }
        let trusted: unknown;
        if (latest.trim()) {
          try { trusted = JSON.parse(latest); } catch { throw Error("The latest state file is not valid JSON"); }
        }
        try {
          setReport(await ref.manage({ ...base, action: "restore", text: JSON.stringify({ snapshot, latest: trusted }) }, ctx));
        } finally {
          setRows(JSON.parse(await ref.manage({ ...base, action: "list" }, ctx)) as Entry[]);
          setStatus(JSON.parse(await ref.manage({ ...base, action: "status" }, ctx)) as StatusReport);
        }
        return;
      }
      if (operation === "review") {
        if (!window.confirm("Confirm that the listed records are the current ones to trust?")) return;
        try {
          setReport(await ref.manage({ ...base, action: "review" }, ctx));
        } finally {
          setRows(JSON.parse(await ref.manage({ ...base, action: "list" }, ctx)) as Entry[]);
          setStatus(JSON.parse(await ref.manage({ ...base, action: "status" }, ctx)) as StatusReport);
        }
        return;
      }
      const result = await ref.manage({ ...base, action: operation }, ctx);
      if (operation === "export" || operation === "state") {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([result], { type: "application/json" }));
        link.download = operation === "state" ? "memory-state.json" : "memory.json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        return;
      }
      setRows(JSON.parse(result) as Entry[]);
      setStatus(JSON.parse(await ref.manage({ ...base, action: "status" }, ctx)) as StatusReport);
      if (operation !== "list") setGrants([]);
      setEditing(null);
      setText("");
    });
  }
  const run = (operation: Operation, entry?: Entry) => refresh(operation, entry);
  function reviewAction(operation: "review-now" | "approve" | "dismiss", id = "") {
    if (hold.kind !== "ready" || access.kind !== "ready") return;
    action.run(async ctx => {
      const ref = hold.held.plain;
      const base = { kind, scope, date, text, id, revision: "", version: "0", session: session ?? "" };
      setReport(await ref.manage({ ...base, action: operation }, ctx));
      setStatus(JSON.parse(await ref.manage({ ...base, action: "status" }, ctx)) as StatusReport);
      if (operation !== "review-now") {
        setRows(JSON.parse(await ref.manage({ ...base, action: "list" }, ctx)) as Entry[]);
        setGrants(JSON.parse(await access.held.plain.access({ action: "list", key: "", scope: "", id: "", revision: "" }, ctx)));
      }
    });
  }
  async function readFile(file: File | undefined, set: (value: string) => void) {
    if (!file) return;
    set(await file.text());
  }
  if (hold.kind !== "ready") return null;
  return <details style={{ width: "100%", overflowWrap: "anywhere" }} onToggle={event => {
    if (event.currentTarget.open) run("list");
    else { setRows([]); setText(""); setEditing(null); setStatus(null); setReport(""); }
  }}>
    <summary>Memory</summary>
    <p>Owner only. Chat access requires approval. Start a fresh chat after a correction or removal. Forgetting removes active records. Original files, chats, backups and past provider requests may remain.</p>
    {status && <>
      <p>{status.verification.ok
        ? `State verified (generation ${status.state?.generation ?? 0}, ${status.state?.records.length ?? 0} known records, ${status.state?.excluded.filter(item => !item.id.startsWith("tombstone:")).length ?? 0} withdrawn).`
        : `Owner review required: ${status.verification.problem ?? "state could not be verified"}`}</p>
      {!status.verification.ok && <button onClick={() => run("review")}>Confirm reviewed records</button>}
    </>}
    {report && <div>
      <p>Last restore/review result:</p>
      <textarea aria-label="Restore result" readOnly value={report} style={{ width: "100%", minHeight: 60 }} />
    </div>}
    <fieldset disabled={action.pending} style={{ display: "grid", gap: 6, minWidth: 0 }}>
      {policy && <>
        <strong>Read memory</strong>
        <select aria-label="Read memory" value={policy.mode} onChange={e => setPolicy({ ...policy, mode: e.target.value as Policy["mode"] })}>
          <option value="all">All my private conversations</option>
          <option value="ask">Ask per conversation</option>
          <option value="disabled">Disabled</option>
        </select>
        {policy.mode === "all" && <>
          {(!policy.scopes.length || !policy.providers.length) && <p>Sharing mode enabled. Select scopes and providers before any conversation can read memory.</p>}
          <p>Scopes</p>
          {[...new Set([...policy.scopes, scope.trim(), ...rows.map(row => row.scope)])].filter(Boolean).map(name =>
            <label key={name}><input type="checkbox" checked={policy.scopes.includes(name)} onChange={e =>
              setPolicy({ ...policy, scopes: e.target.checked ? [...policy.scopes, name] : policy.scopes.filter(x => x !== name) })} />{name}</label>)}
          <p>Providers seen in private chats. Send a greeting and refresh to register a provider ID.</p>
          {[...new Set([...policy.providers, ...policy.observed])].map(name =>
            <label key={name}><input type="checkbox" checked={policy.providers.includes(name)} onChange={e =>
              setPolicy({ ...policy, providers: e.target.checked ? [...policy.providers, name] : policy.providers.filter(x => x !== name) })} />{name}</label>)}
          <details open>
            <summary>Core memory</summary>
            <p>Select records to include in private chats. Save settings to apply changes. Updated records need selection again. The limit is {CORE_TOKEN_LIMIT} tokens using a conservative UTF-8 byte bound for byte-fallback tokenizers.</p>
            {rows.filter(row => !row.unavailable && policy.scopes.includes(row.scope)).map(row => {
              const legacy = rows.find(item => item.id === policy.core?.id && item.revision === policy.core.revision);
              const selected = policy.coreRecords ?? (legacy ? [legacy] : []);
              const included = selected.some(item => item.id === row.id && item.version === row.version && item.revision === row.revision);
              return <label key={row.id} style={{ display: "block" }}>
                <input type="checkbox" checked={included}
                  disabled={!included && selected.length >= CORE_RECORD_LIMIT && !selected.some(item => item.id === row.id)}
                  onChange={event => {
                    const next = selected.filter(item => item.id !== row.id);
                    if (event.target.checked) next.push(row);
                    setPolicy({ ...policy, core: undefined, coreRecords: next.map(({ id, revision, version }) => ({ id, revision, version })) });
                  }} />
                {row.scope} · {row.kind} · v{row.version} · {row.text}
              </label>;
            })}
            {policy.corePreview && <>
              <p>Saved projection · {policy.corePreview.used} / {policy.corePreview.budget} token upper bound</p>
              {policy.corePreview.prompt && <pre style={{ whiteSpace: "pre-wrap" }}>{policy.corePreview.prompt}</pre>}
              {policy.corePreview.skipped.length > 0 && <p>{policy.corePreview.skipped.length} selected records are stale, outside the selected scopes, unsafe or over budget.</p>}
            </>}
          </details>
        </>}
        <strong>Automatic learning</strong>
        <label><input type="checkbox" checked={!!policy.learning} onChange={e => setPolicy({
          ...policy,
          learning: e.target.checked ? {
            scopes: policy.scopes.length ? [...policy.scopes] : [scope.trim() || "Personal"],
            provider: policy.providers[0] ?? policy.observed[0] ?? "", model: "", save: "review", since: 1,
          } : undefined,
        })} />Review new private chats for durable memory</label>
        {policy.learning && <>
          <p>Learning scopes</p>
          {[...new Set([...policy.learning.scopes, scope.trim(), ...rows.map(row => row.scope), ...policy.scopes])].filter(Boolean).map(name =>
            <label key={name}><input type="checkbox" checked={policy.learning!.scopes.includes(name)} onChange={e =>
              setPolicy({ ...policy, learning: { ...policy.learning!, scopes: e.target.checked ? [...policy.learning!.scopes, name] : policy.learning!.scopes.filter(x => x !== name) } })} />{name}</label>)}
          <p>Allowed providers (used for memory reads and review requests)</p>
          {[...new Set([...policy.providers, ...policy.observed, policy.learning.provider])].filter(Boolean).map(name =>
            <label key={name}><input type="checkbox" checked={policy.providers.includes(name)} onChange={e =>
              setPolicy({ ...policy, providers: e.target.checked ? [...policy.providers, name] : policy.providers.filter(x => x !== name) })} />{name}</label>)}
          <label>Review provider <select aria-label="Review provider" value={policy.learning.provider} onChange={e => {
            const provider = e.target.value;
            setPolicy({
              ...policy,
              providers: provider && !policy.providers.includes(provider) ? [...policy.providers, provider] : policy.providers,
              learning: { ...policy.learning!, provider },
            });
          }}>
            <option value="">Choose provider</option>
            {[...new Set([...policy.providers, ...policy.observed, policy.learning.provider])].filter(Boolean).map(name => <option key={name} value={name}>{name}</option>)}
          </select></label>
          <input aria-label="Review model" placeholder="Review model ID" value={policy.learning.model} onChange={e =>
            setPolicy({ ...policy, learning: { ...policy.learning!, model: e.target.value } })} />
          <p>If the review model is unavailable in this chat, select it here once and choose Review now. Reviews can still run in other chats that have loaded their configured model.</p>
          <label>Save policy <select aria-label="Learning save policy" value={policy.learning.save} onChange={e =>
            setPolicy({ ...policy, learning: { ...policy.learning!, save: e.target.value as "auto" | "review" } })}>
            <option value="review">Save new memories only after review</option>
            <option value="auto">Auto-save evidenced preferences and lessons</option>
          </select></label>
          <p>{policy.learning.save === "auto"
            ? "Clear preferences and confirmed lessons may save after verification. Conflicts, uncertain items and other kinds wait for approval."
            : "New candidates wait for approval in Memory. No active record changes during review."} Review checks each candidate against its source, uses only new private turns after saving these settings, runs in the background, and never grants access to your memory.</p>
        </>}
        <button disabled={!!policy.learning && (!policy.learning.scopes.length || !policy.learning.provider.trim() ||
          !policy.learning.model.trim() || !policy.providers.includes(policy.learning.provider))} onClick={saveSettings}>Save settings and clear temporary approvals</button>
        {policy.learning && <button onClick={() => reviewAction("review-now")} disabled={!session || action.pending}>Review now</button>}
        {policy.learning && !session && <p>Open a private chat session to run a review.</p>}
        {status?.review && <div>
          <p>Review runs: {status.review.totals.runs} · tokens input {status.review.totals.input}, output {status.review.totals.output}, cache read {status.review.totals.cacheRead}, cache write {status.review.totals.cacheWrite} · {status.review.totals.duration} ms · saved {status.review.totals.saved}, pending {status.review.totals.pending}, rejected {status.review.totals.rejected}, duplicates {status.review.totals.duplicates}</p>
          {status.review.manualPending && <p>Manual review requested. Refresh to see the latest run.</p>}
          {status.review.recentRuns.map(item => <div key={item.id}>
            <strong>{item.status} · {item.provider}/{item.model}</strong>
            <p>{item.turns} turns · {item.duration} ms · tokens in {item.input}, out {item.output}, cache {item.cacheRead}/{item.cacheWrite} · saved {item.saved}, pending {item.pending}, rejected {item.rejected}, duplicates {item.duplicates}{item.error ? " · " + item.error : ""}</p>
          </div>)}
          {status.review.pendingCandidates.map(candidate => <div key={candidate.id}>
            <strong>Review candidate · {candidate.scope} · {candidate.kind} · {candidate.date}</strong>
            <MemoryDiff candidate={candidate} />
            <p>Evidence: {candidate.quote} · session {candidate.sourceSession} · entry {candidate.sourceEntry} · {candidate.reason ?? ""}</p>
            <button disabled={action.pending} onClick={() => reviewAction("approve", candidate.id)}>Approve</button>
            <button disabled={action.pending} onClick={() => { if (window.confirm("Dismiss this candidate and stop the same suggestion from reappearing?")) reviewAction("dismiss", candidate.id); }}>Dismiss</button>
          </div>)}
          {status.review.recentChanges?.length ? <details>
            <summary>Recent saved changes</summary>
            {status.review.recentChanges.map(candidate => <div key={candidate.id}>
              <strong>{candidate.scope} · {candidate.kind} · {candidate.date}</strong>
              <MemoryDiff candidate={candidate} />
              <p>Evidence: {candidate.quote} · session {candidate.sourceSession} · entry {candidate.sourceEntry}</p>
            </div>)}
          </details> : null}
        </div>}
      </>}
      {!editing && <>
        <input aria-label="Scope" value={scope} onChange={e => setScope(e.target.value)} />
        <input aria-label="Date" type="date" value={date} onChange={e => setDate(e.target.value)} />
        <select aria-label="Kind" value={kind} onChange={e => setKind(e.target.value as Kind)}>
          {["note","fact","plan","event","preference","lesson"].map(k => <option key={k}>{k}</option>)}
        </select>
      </>}
      <textarea aria-label="Memory text or Markdown path" placeholder="Text or absolute .md path" value={text} onChange={e => setText(e.target.value)} />
      {editing ? <>
        <button onClick={() => run("correct", editing)}>Save correction as local record</button>
        <button onClick={() => { setEditing(null); setText(""); }}>Cancel</button>
      </> : <>
        <button onClick={() => run("save")}>Save text</button>
        <button onClick={() => run("link")}>Authorize read-only file</button>
        <button onClick={() => run("import")}>Import file copy</button>
        <button onClick={() => run("export")}>Export backup</button>
        <button onClick={() => run("state")}>Export latest state</button>
        <button onClick={() => run("list")}>Refresh</button>
      </>}
      <div>
        <p>Restore a backup (requires a separately exported latest state to reject withdrawn or superseded records):</p>
        <label>Backup JSON <input aria-label="Backup file" type="file" accept=".json,application/json" onChange={e => readFile(e.target.files?.[0], setBackup)} /></label>
        <label>Latest state JSON <input aria-label="Latest state file" type="file" accept=".json,application/json" onChange={e => readFile(e.target.files?.[0], setLatest)} /></label>
        <button onClick={() => run("restore")}>Restore from backup</button>
      </div>
      {grants.map(([key, grant]) => <div key={key}>
        <p>Session {grant.session} · Provider {grant.provider} · {grant.scope || "No access"}</p>
        {policy?.mode === "ask" && <>
        <button onClick={() => change(key, "allow")}>Allow {scope}</button>
        <button onClick={() => change(key, "remove")}>Revoke</button>
        {grant.core && <button onClick={() => change(key, "core")}>Stop including preference</button>}
        {rows.filter(row => row.kind === "preference" && row.scope === grant.scope && new TextEncoder().encode(row.text).length <= 256).map(row =>
          <button key={row.id} onClick={() => change(key, "core", row)}>Include every turn: {row.text}</button>)}
        </>}
        {grant.proposal && <div>
          <p>Review {grant.proposal.action} · {grant.proposal.text}</p>
          <button onClick={() => {
            const proposal = grant.proposal!;
            const row = rows.find(r => r.id === proposal.id && r.revision === proposal.revision);
            if (proposal.action === "forget") {
              if (row && window.confirm("Forget " + row.text + "?")) run("forget", row);
            } else if (row || proposal.action === "remember") {
              setScope(grant.scope);
              setEditing(row ?? null);
              setText(proposal.text);
            }
          }}>Review change</button>
          <button onClick={() => change(key, "dismiss")}>Dismiss</button>
        </div>}
      </div>)}
      {topics.length > 1 && <label>Record scope <select aria-label="Record scope" value={topics.includes(topic) ? topic : ""} onChange={event => setTopic(event.target.value)}>
        <option value="">All scopes</option>
        {topics.map(name => <option key={name}>{name}</option>)}
      </select></label>}
      {rows.filter(row => !topics.includes(topic) || row.scope === topic).map(row => <div key={row.id}>
        <strong>{row.scope} · {row.kind}{row.unavailable ? " · source unavailable" : ""}</strong>
        <p>{row.date} · {row.source} · v{row.version}</p>
        {row.provenance && <p>Source: session {row.provenance.session ?? "owner"} · entry {row.provenance.entry ?? "-"} · recorded {row.provenance.recorded ?? "-"} · basis {row.provenance.basis ?? "-"}{row.provenance.quote ? " · evidence: " + row.provenance.quote : ""}</p>}
        <p>{row.unavailable ? "Source unavailable — restore or reconnect the file, or forget this record." : row.text}</p>
        <button disabled={!row.text || row.unavailable} onClick={() => { setEditing(row); setText(row.text); }}>Edit</button>
        <button onClick={() => { if (window.confirm(row.provenance ? "Undo this learned memory and stop reading its source?" : "Forget this memory and stop reading its source?")) run("forget", row); }}>{row.provenance ? "Undo and forget" : "Forget"}</button>
      </div>)}
    </fieldset>
    <ErrorLine text={action.error} />
  </details>;
}

function Shortcut() {
  const [session] = usePreference(primary);
  const links = useLinks();
  const route = useRoute();
  const current = route.kind === "target" && route.target.kind === "workspace" ? sessionOf(route.target.workspace) : undefined;
  return <><div style={{ display: "flex", alignItems: "center", gap: 8, padding: 8 }}>
    <img alt="" src={logo} width={24} height={24} />
    <strong>Midi Rill</strong>
    {session && <a style={{ color: "inherit", marginLeft: "auto" }} href={links.href({ kind: "workspace", workspace: session })}>Main chat</a>}
  </div><MemoryPanel session={current} /></>;
}

function Choose({ where }: ComposerButtonProps) {
  const [current, set] = usePreference(primary);
  const action = useAction();
  const session = where.session;
  if (!session) return null;
  const selected = current === session;
  const label = selected ? "Main chat" : "Set as main chat";
  return <>
    <Tooltip.Root>
      <Tooltip.Trigger render={
        <IconButton
          aria-label={label}
          aria-pressed={selected}
          aria-disabled={selected || action.pending}
          hierarchy="tertiary"
          semantic={selected ? "information" : "neutral"}
          onClick={() => {
            if (!selected && !action.pending) action.run(ctx => set(session, ctx));
          }}
        />
      }>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24"
          fill={selected ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
          <path d="m12 2 3 6.4 7 1-5 5 .9 7-5.9-3.3-6 3.3 1-7-5-5 7-1Z" />
        </svg>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner side="top">
          <Tooltip.Popup>{label}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
    <ErrorLine text={action.error} />
  </>;
}

export default defineFacet((_host, self) => {
  self.contribute(CodingRailSections, [
    { slot: "header", order: 1, part: midi.id("shortcut"), component: Shortcut },
  ]);
  composerPart(self, { slot: "controls", part: midi.id("choose"), component: Choose });
});
