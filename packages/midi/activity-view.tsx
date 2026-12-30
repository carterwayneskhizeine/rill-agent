import { PI_WORKSPACE, RequestInbox, RolePlaces, sessionOf, uuidv7, type RequestView, type RolePlaceRow, type SessionId, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ErrorLine, PageConnection, RequestCard, useAction, useHeld, useLinks, useRegistry, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import {
  activityRank,
  coordinatedSessionOf,
  reportOf,
  reportsByThread,
  statusOfThread,
  summaryOf,
  type ActivityMade,
  type ActivityReport,
  type ActivityStatus,
} from "./activity.ts";
import { COORDINATOR_WORKSPACE_KIND } from "./coordinator.ts";
import { midi } from "./plugin.ts";

export const activityApp = midi.app("activity");

const LIST = ["list"] as const;
const READ = ["revision"] as const;
const WORKSPACE_READ = ["info", "activity", "children"] as const;
const EVERYWHERE = {
  under: PI_WORKSPACE,
  kind: COORDINATOR_WORKSPACE_KIND,
  containers: false,
  makes: "",
  activity: true,
} as const;

const REQUEST_PAGE = 100;
const REQUEST_PAGES = 5;
const REPORT_PAGE = 100;
const REPORT_PAGES = 5;

type Waiting = ReadonlyMap<SessionId, readonly RequestView[]>;
type ReportsState =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable"; readonly why?: string }
  | { readonly kind: "failed"; readonly error: string }
  | { readonly kind: "ready"; readonly byThread: ReadonlyMap<string, ActivityReport> };

const NO_WAITING: Waiting = new Map();

/** The public, actionable requests waiting for the reader, by the worker session asking. */
function useWaiting(): Waiting {
  const hold = useHeld(RequestInbox, {}, READ);
  const held = hold.kind === "ready" ? hold.held : undefined;
  const revision = held?.data.revision;
  const connection = useRegistry(PageConnection);
  const connected = connection === undefined || connection === "connected";
  const { overlap } = useAction(held);
  const [waiting, setWaiting] = useState<Waiting>(NO_WAITING);
  useEffect(() => {
    if (held === undefined || !connected || revision === undefined) return;
    let current = true;
    void overlap(async (ctx) => {
      const views: RequestView[] = [];
      let after: RequestView["request"] | undefined;
      for (let page = 0; page < REQUEST_PAGES; page++) {
        const read = await held.plain.actionablePage({ limit: REQUEST_PAGE, ...(after === undefined ? {} : { after }) }, ctx);
        views.push(...read.rows);
        after = read.next;
        if (after === undefined) break;
      }
      const bySession = new Map<SessionId, RequestView[]>();
      for (const view of [...views].sort((a, b) => a.raisedAt - b.raisedAt)) {
        const session = view.conversation?.session;
        if (session === undefined) continue;
        const list = bySession.get(session);
        if (list === undefined) bySession.set(session, [view]);
        else list.push(view);
      }
      return bySession;
    }).then((answer) => {
      if (current && answer.kind === "done") setWaiting(answer.value);
    });
    return () => {
      current = false;
    };
  }, [held, connected, revision, overlap]);
  return waiting;
}

/** Coordinator report entries from the coordinator's public transcript, newest per thread. */
function useCoordinatorReports(
  session: SessionId | undefined,
  conversation: typeof ROOT_MAIN | undefined,
  revision: string,
): ReportsState {
  const hold = useHeld(AgentConversation, session === undefined || conversation === undefined ? undefined : { session, conversation }, []);
  const held = hold.kind === "ready" ? hold.held : undefined;
  const reader = held?.can.read;
  const connection = useRegistry(PageConnection);
  const connected = connection === undefined || connection === "connected";
  const { overlap } = useAction(reader);
  const key = session === undefined || conversation === undefined ? "" : `${session}|${conversation}|${revision}`;
  const [loaded, setLoaded] = useState<{ readonly key: string; readonly state: ReportsState }>();
  useEffect(() => {
    if (key === "" || reader === undefined || !connected) return;
    let current = true;
    void overlap(async (ctx) => {
      const entries: unknown[] = [];
      const seen = new Set<number>();
      let maxEntry: number | undefined;
      for (let page = 0; page < REPORT_PAGES; page++) {
        const answer = await reader.entries(
          {
            limit: REPORT_PAGE,
            order: "descending",
            ...(maxEntry === undefined ? {} : { maxEntry: maxEntry as never }),
          },
          ctx,
        );
        for (const item of answer.items) {
          if (typeof item === "object" && item !== null && "id" in item) {
            const id = (item as { id?: unknown }).id;
            if (typeof id === "number") {
              if (seen.has(id)) continue;
              seen.add(id);
            }
          }
          entries.push(item);
        }
        const last = answer.items.at(-1);
        const lastId = typeof last === "object" && last !== null && "id" in last ? (last as { id?: unknown }).id : undefined;
        if (!answer.more || typeof lastId !== "number" || maxEntry === lastId) break;
        maxEntry = lastId;
      }
      return reportsByThread(entries);
    }).then((answer) => {
      if (!current) return;
      if (answer.kind === "done") setLoaded({ key, state: { kind: "ready", byThread: answer.value } });
      else setLoaded({ key, state: { kind: "failed", error: answer.error } });
    });
    return () => {
      current = false;
    };
  }, [key, reader, connected, overlap]);

  if (session === undefined || conversation === undefined) return { kind: "unavailable", why: "No Coordinator session is reported." };
  if (hold.kind === "loading") return { kind: "loading" };
  if (hold.kind === "unavailable") return { kind: "unavailable", ...(hold.why === undefined ? {} : { why: hold.why }) };
  if (hold.kind === "failed") return { kind: "failed", error: hold.error };
  if (reader === undefined) return { kind: "unavailable", why: "This account cannot read the Coordinator conversation." };
  if (loaded?.key !== key) return { kind: "loading" };
  return loaded.state;
}

export function ActivityIcon() {
  return (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 6h10M4 12h7M4 18h8" />
      <path d="m17 7 2 2 3-4" />
      <circle cx="18" cy="16" r="3" />
    </svg>
  );
}

const PAGE: CSSProperties = { width: "100%", maxWidth: 960, margin: "0 auto", padding: 16, boxSizing: "border-box", display: "grid", gap: 16, minWidth: 0 };
const NOTE: CSSProperties = { margin: 0, opacity: 0.78, lineHeight: 1.45 };
const SECTION: CSSProperties = { display: "grid", gap: 10, minWidth: 0 };
const CARD: CSSProperties = { display: "grid", gap: 8, padding: 12, border: "1px solid rgba(128,128,128,0.3)", borderRadius: 10, minWidth: 0, overflowWrap: "anywhere" };
const ROW: CSSProperties = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, minWidth: 0 };
const MUTED: CSSProperties = { opacity: 0.72, fontSize: "0.9em", minWidth: 0 };
const LINK: CSSProperties = { color: "inherit", textDecoration: "underline", textUnderlineOffset: 2 };
const BUTTON: CSSProperties = { padding: "4px 10px", border: "1px solid rgba(128,128,128,0.45)", borderRadius: 7, background: "transparent", color: "inherit", cursor: "pointer", font: "inherit" };
const BADGE: CSSProperties = { display: "inline-block", padding: "2px 8px", borderRadius: 999, fontSize: "0.82em", fontWeight: 600, border: "1px solid transparent" };
const REPORT: CSSProperties = { whiteSpace: "pre-wrap", padding: 8, borderRadius: 8, background: "rgba(128,128,128,0.09)", maxHeight: 180, overflow: "auto", margin: 0 };
const FIELD: CSSProperties = { width: "100%", boxSizing: "border-box", minHeight: 60, padding: 8, borderRadius: 8, border: "1px solid rgba(128,128,128,0.45)", background: "transparent", color: "inherit", font: "inherit", resize: "vertical" };

function tone(status: ActivityStatus): CSSProperties {
  const background = status.kind === "waiting" ? "rgba(245,158,11,0.22)"
    : status.kind === "working" ? "rgba(59,130,246,0.22)"
    : status.kind === "failed" || status.kind === "uncertain" ? "rgba(239,68,68,0.22)"
    : status.kind === "pending" ? "rgba(168,85,247,0.22)"
    : status.kind === "complete" ? "rgba(34,197,94,0.22)"
    : "rgba(148,163,184,0.25)";
  return { ...BADGE, background };
}

function outcomeLabel(outcome: string): string {
  if (outcome === "answered") return "reported done";
  if (outcome === "failed") return "failed";
  if (outcome === "missed") return "missed";
  if (outcome === "stopped") return "stopped";
  return outcome;
}

/** The Rill Activity supplement: Coordinator owns the workspace, threads, goal, Context and resolved history. */
export function ActivityPage() {
  const places = useHeld(RolePlaces, EVERYWHERE, LIST);
  const waiting = useWaiting();

  let body: ReactNode;
  if (places.kind === "loading") {
    body = <p style={NOTE}>Loading coordinated workspaces…</p>;
  } else if (places.kind === "failed") {
    body = <ErrorLine text={places.error} />;
  } else if (places.kind === "unavailable") {
    body = <p style={NOTE}>{places.why ?? "Coordinated workspaces are not available to this account."}</p>;
  } else {
    const rows = [...places.held.data.list.rows].sort((a, b) => (b.activity?.touchedAt ?? 0) - (a.activity?.touchedAt ?? 0));
    body = rows.length === 0
      ? <p style={NOTE}>No coordinated workspaces yet. Create one in Coordinator.</p>
      : rows.map((row) => <WorkspaceSection key={row.workspace} row={row} waiting={waiting} />);
  }

  return (
    <div data-midi-activity="" style={PAGE}>
      <div style={SECTION}>
        <h2 style={{ margin: 0 }}>Activity</h2>
        <p style={NOTE}>
          Coordinator owns tasks, reports and resolved history. This view labels what its public report cards and Roam session summaries
          say about each thread. Workspace goals, Context and Resolve/Reopen stay in Coordinator.
        </p>
        <p style={NOTE}>
          No verification result is recorded, so Rill never marks a task verified complete. A completed label means only that the worker
          reported it. External files appear in report text; only Roam documents, widgets and boards have direct links.
        </p>
      </div>
      {body}
    </div>
  );
}

function WorkspaceSection({ row, waiting }: { readonly row: RolePlaceRow; readonly waiting: Waiting }) {
  const workspace = useWorkspace(row.workspace, WORKSPACE_READ);
  const links = useLinks();
  if (workspace.kind === "loading") return <p style={NOTE}>Loading {row.name}…</p>;
  if (workspace.kind === "failed") return <ErrorLine text={workspace.error} />;
  if (workspace.kind === "unavailable") return <p style={NOTE}>{workspace.why ?? `${row.name} is not available to this account.`}</p>;

  const { info, activity, children } = workspace.held.data;
  const sessionString = coordinatedSessionOf(activity.summary);
  const coordinatorSession = sessionString === undefined ? undefined : sessionOf(sessionString as WorkspaceId);
  const coordinatorPresence: { readonly touchedAt: number; readonly summary: unknown } | undefined = children.rows
    .map((child) => child.kind === SessionWorkspace.name && sessionOf(child.workspace) === coordinatorSession && child.presence.kind === "present" ? child.presence : undefined)
    .find((presence) => presence !== undefined);
  const threadRows = children.rows.flatMap((child) => {
    if (child.presence.kind !== "present") return [];
    const session = sessionOf(child.workspace);
    if (child.kind !== SessionWorkspace.name || session === coordinatorSession) return [];
    return [{
      session,
      name: child.name,
      private: child.presence.access.private,
      touchedAt: child.presence.touchedAt,
      summary: summaryOf(child.presence.summary),
    }];
  });
  const coordinatorSummary = summaryOf(coordinatorPresence?.summary);
  const reportRevision = `${coordinatorPresence?.touchedAt ?? 0}|${coordinatorSummary.run ?? ""}|${coordinatorSummary.answeredAt ?? 0}|${activity.touchedAt}`;
  return <WorkspaceBody
    coordinatorSession={coordinatorSession}
    infoName={info.name}
    linksHref={links.href({ kind: "workspace", workspace: row.workspace }, { kind: "default" })}
    reportRevision={reportRevision}
    waiting={waiting}
    workspaceId={row.workspace}
    threadRows={threadRows}
  />;
}

type ThreadRow = {
  readonly session: SessionId;
  readonly name: string;
  readonly private: boolean;
  readonly touchedAt: number;
  readonly summary: ReturnType<typeof summaryOf>;
};

function WorkspaceBody(props: {
  readonly coordinatorSession: SessionId | undefined;
  readonly infoName: string;
  readonly linksHref: string;
  readonly reportRevision: string;
  readonly waiting: Waiting;
  readonly workspaceId: WorkspaceId;
  readonly threadRows: readonly ThreadRow[];
}) {
  const { coordinatorSession, infoName, linksHref, reportRevision, waiting, threadRows } = props;
  const reports = useCoordinatorReports(coordinatorSession, coordinatorSession === undefined ? undefined : ROOT_MAIN, reportRevision);
  if (reports.kind === "loading" && coordinatorSession !== undefined) {
    return (
      <section style={SECTION} data-midi-workspace={props.workspaceId}>
        <SectionHead name={infoName} href={linksHref} />
        <p style={NOTE}>Reading Coordinator reports…</p>
      </section>
    );
  }
  const reportMap = reports.kind === "ready" ? reports.byThread : undefined;
  const cards = threadRows.map((thread) => {
    const requests = waiting.get(thread.session) ?? [];
    const report = reportMap?.get(thread.session);
    const status = statusOfThread({
      summary: thread.summary,
      hasRequest: requests.length > 0,
      ...(report === undefined ? {} : { report }),
      ...(reports.kind === "ready" ? {} : { reportsUnavailable: true }),
      touchedAt: thread.touchedAt,
    });
    return { ...thread, requests, ...(report === undefined ? {} : { report }), status };
  }).sort((a, b) => activityRank(a.status) - activityRank(b.status) || b.touchedAt - a.touchedAt);

  return (
    <section style={SECTION} data-midi-workspace={props.workspaceId}>
      <SectionHead name={infoName} href={linksHref} />
      {reports.kind === "failed" ? <ErrorLine text={reports.error} /> : null}
      {reports.kind === "unavailable" ? <p style={NOTE}>{reports.why ?? "Coordinator reports are not available for this workspace."}</p> : null}
      {cards.length === 0 ? <p style={NOTE}>No threads in this workspace yet.</p> : cards.map((card) => (
        <ThreadCard key={card.session} {...card} />
      ))}
    </section>
  );
}

function SectionHead({ name, href }: { readonly name: string; readonly href: string }) {
  return (
    <div style={ROW}>
      <h3 style={{ margin: 0 }}>{name}</h3>
      <a data-midi-open-coordinator="" href={href} style={{ ...LINK, marginLeft: "auto" }}>Open in Coordinator</a>
    </div>
  );
}

type ThreadCardProps = ThreadRow & {
  readonly requests: readonly RequestView[];
  readonly report?: ActivityReport;
  readonly status: ActivityStatus;
};

function ThreadCard({ session, name, private: privateThread, touchedAt, summary, requests, report, status }: ThreadCardProps) {
  const links = useLinks();
  const [panel, setPanel] = useState<"guide" | "stop" | undefined>(undefined);
  const conversation = ROOT_MAIN;
  return (
    <article data-midi-thread={session} data-midi-status={status.kind} style={CARD}>
      <div style={ROW}>
        <span style={tone(status)}>{status.label}</span>
        <strong>{name}</strong>
        {privateThread ? <span style={MUTED}>Private</span> : null}
        <span style={{ ...MUTED, marginLeft: "auto" }}>{new Date(touchedAt).toLocaleString()}</span>
      </div>
      <div style={MUTED}>{status.detail}</div>
      <div style={ROW}>
        <a data-midi-thread-link={session} href={links.href({ kind: "workspace", workspace: session }, { kind: "default" })} style={LINK}>
          {report === undefined ? "Open worker session" : "Open result / worker session"}
        </a>
        <button type="button" data-midi-thread-guide={session} style={BUTTON} onClick={() => setPanel(panel === "guide" ? undefined : "guide")}>
          Guide
        </button>
        {status.running ? (
          <button type="button" data-midi-thread-stop={session} style={BUTTON} onClick={() => setPanel(panel === "stop" ? undefined : "stop")}>
            Stop
          </button>
        ) : null}
      </div>
      {report !== undefined ? (
        <div data-midi-result={session} style={{ display: "grid", gap: 4 }}>
          <div style={MUTED}>Latest report ({outcomeLabel(report.outcome)})</div>
          <p style={REPORT}>{report.text.trim() || "The report has no text."}</p>
        </div>
      ) : null}
      {report !== undefined && report.made.length > 0 ? (
        <div style={{ ...ROW, gap: 10 }} data-midi-deliverables={session}>
          {report.made.map((made) => <MadeLink key={made.thing} made={made} thread={session} />)}
        </div>
      ) : null}
      {requests.map((request) => <Asked key={request.request} request={request} />)}
      {panel === "guide" ? <GuidePanel session={session} conversation={conversation} onClose={() => setPanel(undefined)} /> : null}
      {panel === "stop" ? <StopPanel session={session} conversation={conversation} onClose={() => setPanel(undefined)} /> : null}
    </article>
  );
}

function MadeLink({ made, thread }: { readonly made: ActivityMade; readonly thread: SessionId }) {
  const links = useLinks();
  return (
    <a data-midi-deliverable={made.thing} href={links.href({ kind: "thing", workspace: thread, thing: made.thing as ThingId }, { kind: "default" })} style={LINK}>
      {made.name}
    </a>
  );
}

function Asked({ request }: { readonly request: RequestView }) {
  const from = request.conversation;
  if (from?.entry === undefined) return <p style={NOTE}>{request.description}</p>;
  return (
    <div data-midi-request={request.request} style={{ minWidth: 0 }}>
      <RequestCard request={request.request} at={{ session: from.session, conversation: from.key, entry: from.entry }} />
    </div>
  );
}

function GuidePanel({ session, conversation, onClose }: { readonly session: SessionId; readonly conversation: typeof ROOT_MAIN; readonly onClose: () => void }) {
  const hold = useHeld(AgentConversation, { session, conversation }, []);
  const held = hold.kind === "ready" ? hold.held : undefined;
  const sender = held?.can.send;
  const action = useAction(held);
  const [text, setText] = useState("");
  if (hold.kind === "loading") return <p style={NOTE}>Loading worker controls…</p>;
  if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
  if (hold.kind === "unavailable") return <p style={NOTE}>{hold.why ?? "Guidance is not available for this worker."}</p>;
  if (sender === undefined) return <p style={NOTE}>This account cannot send guidance to this worker.</p>;
  const submit = () => {
    const words = text.trim();
    if (words === "" || action.pending) return;
    void action.run((ctx) => sender.submit({ parts: [words], whenBusy: "followUp", requestId: uuidv7() }, ctx)).then((result) => {
      if (result.kind === "done") onClose();
    });
  };
  return (
    <div data-midi-guide={session} style={{ display: "grid", gap: 6 }}>
      <textarea
        aria-label={`Guidance for ${session}`}
        data-midi-guide-input={session}
        onChange={(event) => setText(event.target.value)}
        placeholder="Send guidance to this worker"
        style={FIELD}
        value={text}
      />
      <div style={ROW}>
        <button type="button" data-midi-guide-send={session} disabled={text.trim() === "" || action.pending} onClick={submit} style={BUTTON}>
          Send guidance
        </button>
        <button type="button" onClick={onClose} style={BUTTON}>Cancel</button>
        <span style={MUTED}>Sent to the worker session as a follow-up.</span>
      </div>
      <ErrorLine text={action.error} />
    </div>
  );
}

function StopPanel({ session, conversation, onClose }: { readonly session: SessionId; readonly conversation: typeof ROOT_MAIN; readonly onClose: () => void }) {
  const hold = useHeld(AgentConversation, { session, conversation }, []);
  const held = hold.kind === "ready" ? hold.held : undefined;
  const stop = held?.can.stop?.abort;
  const action = useAction(held);
  if (hold.kind === "loading") return <p style={NOTE}>Loading worker controls…</p>;
  if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
  if (hold.kind === "unavailable") return <p style={NOTE}>{hold.why ?? "Stopping is not available for this worker."}</p>;
  if (stop === undefined) return <p style={NOTE}>This account cannot stop this worker.</p>;
  return (
    <div data-midi-stop={session} style={{ display: "grid", gap: 6 }}>
      <div style={ROW}>
        <button
          type="button"
          data-midi-stop-confirm={session}
          disabled={action.pending}
          onClick={() => {
            void action.run(stop).then((result) => {
              if (result.kind === "done") onClose();
            });
          }}
          style={BUTTON}
        >
          Stop worker
        </button>
        <button type="button" onClick={onClose} style={BUTTON}>Cancel</button>
        <span style={MUTED}>Stopping ends the current run; the transcript and files stay.</span>
      </div>
      <ErrorLine text={action.error} />
    </div>
  );
}
