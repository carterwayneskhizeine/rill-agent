import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction, useHeld, useLinks } from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { composerPart, type ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import type { Entry } from "./memory.ts";
import { type Policy, type Grant, memory, permissions, primary } from "./contract.ts";
import { midi } from "./plugin.ts";
import { logo } from "./logo.ts";

type Kind = "note" | "fact" | "plan" | "event" | "preference";
type Operation = "list" | "save" | "correct" | "forget" | "link" | "import" | "export" | "state" | "status" | "restore" | "review";
type StatusReport = { verification: { ok: boolean; problem?: string }; state?: { generation: number; records: unknown[]; excluded: unknown[] } };
type RestoreReport = { restored: string[]; skipped: { id: string; reason: string }[]; generation: number };

function MemoryPanel() {
  const hold = useHeld(memory, {}, []);
  const access = useHeld(permissions, {}, []);
  const [policy, setPolicy] = useState<(Policy & { observed: string[] }) | null>(null);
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
      const base = { kind, scope, date, text, id: entry?.id ?? "", revision: entry?.revision ?? "", version: String(entry?.version ?? 0) };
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
        ? `State verified (generation ${status.state?.generation ?? 0}, ${status.state?.records.length ?? 0} known records, ${status.state?.excluded.length ?? 0} withdrawn).`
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
              setPolicy({ ...policy, core: undefined, scopes: e.target.checked ? [...policy.scopes, name] : policy.scopes.filter(x => x !== name) })} />{name}</label>)}
          <p>Providers seen in private chats. Send a greeting and refresh to register a provider ID.</p>
          {[...new Set([...policy.providers, ...policy.observed])].map(name =>
            <label key={name}><input type="checkbox" checked={policy.providers.includes(name)} onChange={e =>
              setPolicy({ ...policy, providers: e.target.checked ? [...policy.providers, name] : policy.providers.filter(x => x !== name) })} />{name}</label>)}
          <select aria-label="Standing preference" value={policy.core?.id ?? ""} onChange={e => {
            const row = rows.find(item => item.id === e.target.value);
            setPolicy({ ...policy, core: row ? { id: row.id, revision: row.revision } : undefined });
          }}>
            <option value="">No preference included every turn</option>
            {rows.filter(row => row.kind === "preference" && !row.unavailable && policy.scopes.includes(row.scope) && new TextEncoder().encode(row.text).length <= 256)
              .map(row => <option key={row.id} value={row.id}>{row.text}</option>)}
          </select>
        </>}
        <strong>Automatic learning</strong>
        <label><input type="checkbox" checked={!!policy.learning} onChange={e => setPolicy({
          ...policy, learning: e.target.checked ? { scope: scope.trim(), since: 1 } : undefined,
        })} />Save explicit standing preferences for concise replies or Chinese locally after successful private chats</label>
        {policy.learning && <input aria-label="Learning scope" value={policy.learning.scope} onChange={e =>
          setPolicy({ ...policy, learning: { scope: e.target.value, since: 1 } })} />}
        <button disabled={!!policy.learning && !policy.learning.scope.trim()} onClick={saveSettings}>Save settings and clear temporary approvals</button>
      </>}
      {!editing && <>
        <input aria-label="Scope" value={scope} onChange={e => setScope(e.target.value)} />
        <input aria-label="Date" type="date" value={date} onChange={e => setDate(e.target.value)} />
        <select aria-label="Kind" value={kind} onChange={e => setKind(e.target.value as Kind)}>
          {["note","fact","plan","event","preference"].map(k => <option key={k}>{k}</option>)}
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
      {rows.map(row => <div key={row.id}>
        <strong>{row.scope} · {row.kind}{row.unavailable ? " · source unavailable" : ""}</strong>
        <p>{row.date} · {row.source} · v{row.version}</p>
        <p>{row.unavailable ? "Source unavailable — restore or reconnect the file, or forget this record." : row.text}</p>
        <button disabled={!row.text || row.unavailable} onClick={() => { setEditing(row); setText(row.text); }}>Edit</button>
        <button onClick={() => { if (window.confirm("Forget this memory and stop reading its source?")) run("forget", row); }}>Forget</button>
      </div>)}
    </fieldset>
    <ErrorLine text={action.error} />
  </details>;
}

function Shortcut() {
  const [session] = usePreference(primary);
  const links = useLinks();
  return <><div style={{ display: "flex", alignItems: "center", gap: 8, padding: 8 }}>
    <img alt="" src={logo} width={24} height={24} />
    <strong>Midi Rill</strong>
    {session && <a style={{ color: "inherit", marginLeft: "auto" }} href={links.href({ kind: "workspace", workspace: session })}>Main chat</a>}
  </div><MemoryPanel /></>;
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
