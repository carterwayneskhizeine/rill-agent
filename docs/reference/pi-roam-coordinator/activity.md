# Activity: sessions, tasks and the interface

The product goal in [the OpenAI Dot reference](../openai/README.md) is not just that background work exists, but that a person can see what is running, what needs them, what finished with what result, and open or stop it without reading every message. This page compares that experience with what Coordinator's web facet already offers on Roam 1.12.0.

## Three words, three different things

| Word | What it means | Where it lives here |
| --- | --- | --- |
| **Session** | One conversation with one worker, its messages, tool calls and run state. A worker can have a session without being anyone's task. | Roam `SessionWorkspace`; Coordinator's own session, every thread session and every ordinary Roam session are all sessions. |
| **Task** | An intention that can be dispatched, waited on, stopped and ended with a result. It does not need its own table if an existing durable record can carry those facts. | No global Task kind in Roam. In Coordinator a task is a **thread row** (`notes` in `CoordinatorStore`) plus its child session and its report rows. In Rill CLI, saved tasks are a separate existing mechanism; nothing merges the two. |
| **Activity** | The presentation of tasks and their progress to a person: lists, grouped status, questions, results and controls. It is a view, not another state store. | Coordinator's workspace overview, home tile and report cards, plus Roam's request inbox and ordinary session pages. |

The Coordinator thread is the closest thing to a task, but it was built as a conversation with bookkeeping, not as a general task record. It has no phase field, no dependency on another task, no structured checklist, no stored verification result and no retry count. Adding an Activity screen does not require creating a second database or state machine; the facts that exist can be presented directly, and only genuinely missing facts should be added.

## What Coordinator shows today

### Home: a list of coordinated workspaces

`home.tsx` registers the app's home part. `CoordinatorsHome` lists every coordinated workspace the reader can see, with something waiting first and then by last activity. A row shows:

- the workspace name and its parent place, if it is nested below Pi;
- how many sessions in that place are waiting for the reader (`useWaiting`, sampled through `useHeldEach`);
- for the 20 most recently active workspaces only, a live count of working sessions (`Working`, using each workspace's sessions);
- when the workspace was last active, and a New button that creates another coordinated workspace where the reader may make one.

The placeholder tile in `home-tile.tsx` is the entry point. This is a workspace-level summary, not a cross-workspace list of individual tasks. A person who has five threads in one workspace sees "N waiting" and an aggregate working indicator, then opens the workspace to see the threads.

### Workspace: chat, threads and context

`workspace-screen.tsx` is the Coordinated Workspace page. On a desktop it shows the coordinator conversation and a side panel; on a narrow screen it shows tabs for Chat, Threads and Context. The title row carries the workspace name and goal, sharing state and setup.

- **Threads (`overview.tsx`)** is the task list for this workspace. `groupThreads` in `groups.ts` sorts threads into five groups through `groupOf`:
  - **waiting**: a request the current reader can answer; a failed run is also placed here rather than in a separate failed group;
  - **working**: the thread session reports busy (including subagents) or was started within the last minute;
  - **unread**: an answer exists that this reader has not opened (`isNew` compares `answeredAt` with the reader's `ReadAt`);
  - **idle**: none of the above, including a worker that ended quietly;
  - **resolved**: the reader or coordinator marked it resolved, or it has had no activity for seven days (`QUIET_MS`). This group is folded by default; its open state is stored per workspace with `usePageSlot`.
- A **row** shows a `StatusMark` (busy, request, unread, error or idle as derived from the session summary), the thread title, a Lock icon if it is Private, a one-line state or summary, and the last active time. A request that the current reader can answer appears under the row as a full `RequestCard`, without opening the thread. Someone who holds the `mark` tick gets Resolve or Reopen on the row. A stopped session shows "stopped"; a thread whose worker is waiting for a question with no request visible to this reader shows "waits for answer".
- The list contains every thread for which a row exists, including old ones; clearing or deleting a thread is done through the session workspace, not through a task archive button.

Clicking a row opens the thread page (`panel.tsx` and `thread-head.tsx`): the normal Roam `SessionFrame` with the thread conversation and composer, a head with Resolve/Reopen, **Open in Coding** for coding work, and Close. Starting a thread from the UI uses `StartComposer`. A person can type to the thread directly, stop its run with the ordinary session control, see the model setting and change it where the session parts allow that.

- **Context** is the workspace's documents, widgets and boards, read through the `Results` selection (`serveSelections` in `server.ts`; the tab is built in `context.tsx`). It is where deliverables created in the workspace can be found. Reports delivered to the coordinator conversation are rendered by `report-entry.tsx`, which shows the thread, outcome, report text and any referenced `made` artifact; the full worker transcript stays in the thread.
- **Chat** is the coordinator's own session. It is the place to ask for progress, give new instructions and receive reports. The coordinator agent has tools `start`, `tell`, `look`, `answers`, `read`, `message`, `stop` and `resolve`; those tools update the same thread rows the interface displays, so a change made by the assistant appears in the overview without a separate sync.

### Requests, approvals and stops in the interface

A worker's question is a Roam request and is shown by Roam's own `RequestCard`, both inline in the Threads list and in the normal request inbox. Answering it there enters the thread as a person message. Coordinator contributes a small request description from the arguments captured before the `ask` tool (`worker.ts`) when the settled request itself lacks wording.

A worker's Stop is a Roam session control. Coordinator records that the run was stopped; it does not offer a separate "cancel task" meaning "delete files" or "undo tool calls". A Private thread is hidden from the coordinator agent and from other readers, and its row carries a lock. Sharing a coordinated workspace is the ordinary Roam workspace sharing action; sharing a thread is done on the session itself.

### Notifications

There is no push channel in Coordinator. The visible signals are the unread mark on a row, the waiting group, the waiting and working counts on the workspace row at home, and the request inbox. A report delivered while the coordinator is busy becomes a queued input and a new assistant turn later. Delivery is deduplicated by request id (see [worker lifecycle](worker-lifecycle.md#delivery-and-deduplication)), so a retried delivery does not double-notify in the transcript. There is no per-user read receipt beyond Roam's session read state, no digest, and no email or phone notification.

## Mapping the task states to the Activity groups

```mermaid
flowchart LR
  subgraph Facts["Facts in Roam and Coordinator"]
    S1["start created<br/>givenAt within 60 s"]
    S2["session busy<br/>including subagents"]
    S3["worker asks a request"]
    S4["run ends with answer"]
    S5["run ends in failure"]
    S6["person or coordinator stops"]
    S7["resolved flag set"]
    S8["no activity for 7 days"]
    S9["sweep records missed<br/>no run report"]
  end

  subgraph UI["Activity presentation"]
    G1["working"]
    G2["waiting<br/>inline RequestCard when reader can answer"]
    G3["unread"]
    G4["idle"]
    G5["resolved, folded by default"]
    G6["row state: failed or stopped"]
  end

  S1 --> G1
  S2 --> G1
  S3 --> G2
  S9 --> G2
  S5 --> G2
  S4 -->|"reader has not seen it"| G3
  S4 -->|"reader has seen it"| G4
  S6 --> G6
  S6 --> G4
  S7 --> G5
  S8 --> G5
  G2 -.->|"failure inside waiting group"| G6
```

The map is a computed read model in `groups.ts`, not a stored task status. The same thread can move from working to unread to idle when a report arrives and is opened. `resolved` is a human or coordinator decision, and the seven-day rule is automatic folding to keep long lists usable, not proof that the work succeeded.

### Comparison with Rill's Activity behaviour

Rill's [behaviour rules](../../behavior.md#activity) use these labels: In progress, Blocked, Stopped, Outcome uncertain, Complete. Coordinator does not have those five labels, but most of the facts map directly.

| Rill status | What Coordinator can show | Gap, if any |
| --- | --- | --- |
| **In progress** | `working` group and busy mark; the thread row's one-line note and time. Opening the thread shows the live conversation and tool activity. | No structured stages or checklist; a worker's progress is only its note line and its transcript. No elapsed time or token count on the row. |
| **Blocked** | A worker question appears as a request; the row shows the question card if the reader can answer, otherwise "waits for an answer". The home row counts waiting sessions. | No explicit distinction between needing the person, needing access/approval, and waiting on another worker or external event. There is no dependency edge between threads. Approvals can add an approval request, but Coordinator does not group it separately from questions. |
| **Stopped** | A session stopped by the person or by `stop` shows the stopped state; its transcript and files remain inspectable. | No task-level "stop reason" beyond the run outcome and last messages; no undo of side effects. |
| **Outcome uncertain** | A `missed` report records that a run changed without a report; failed runs stay in the waiting group; the thread has the last conversation and question. | No explicit uncertain status, no record of which external action may have happened, no verification step before a person resolves it. The report wording must carry that meaning. |
| **Complete** | Resolved threads fold into the resolved group; the report card and thread carry the final answer and any deliverables in Context. | Resolved means "the person or coordinator marked it done" or seven quiet days, not "verified within scope". There is no stored verification result, test summary or acceptance field. |

Other Dot-like details:

| Desired Activity fact | Present in Coordinator? | Source or missing part |
| --- | --- | --- |
| List of active and finished tasks | Per workspace, yes; across workspaces only as workspace rows at home | `overview.tsx`, `home.tsx`; no global task list |
| Open the worker session from the task | Yes, row links to the session page | `overview.tsx`, `panel.tsx` |
| Progress, stages and latest meaningful update | Latest line only, updated by the `note` tool or the send text; full step timeline only in the thread | No stages or timeline summary in Coordinator; thread has the raw entries |
| Result and deliverable files | Final answer, report card, workspace Context selection (documents, widgets, boards) | External files exist only as text links; no file browser, no explicit checks/proof section |
| Waiting for a person, a decision or another task | Request cards cover a person's answer; approvals cover a specific tool approval when installed | No wait-for-task graph or combined reason field |
| Stop, continue, guide and change model | Stop from the session; continue or guide by typing to the coordinator or thread; model follows Roam session settings | No row-level pause, stop or retry button in the Threads list; those live in the opened session or in the coordinator chat |
| History and context | All thread rows and sessions persist; resolved group folds old ones; transcripts remain | No search, filter or archive action in Coordinator; no link from a report to an exact message in the thread |
| Non-blocking notification without duplicate delivery | Unread mark, waiting count, home count; report delivery is deduplicated | No push notification; no "already told you" suppression beyond transcript deduplication |
| Outcome verification before Complete | Not built in | Needs a recorded verification fact from the worker or coordinator if Rill wants to claim it |

## What can be reused, and what needs a Rill extension

The native Coordinator screens already answer most of "what is running, what needs me, open it, answer it, look at the result". Building another task list that mirrors these rows would duplicate the plugin's read model and diverge from its delivery rules.

Two kinds of gap remain.

1. **Presentation gaps that fit Rill's behaviour**: a clearer Activity view that uses Coordinator's existing rows and reports makes the five Rill statuses and the missing "verified" / "uncertain" facts readable, and gives a row-level path to stop or steer, and a direct reference to the deliverable or thread result. This can be thin: read the same public Roam session and thing facts, render through a Roam web plugin, and leave Coordinator's store and delivery alone.
2. **Facts that do not exist yet**: explicit verification or acceptance, a stage checklist, a cross-thread dependency, an "outcome uncertain" marker that survives from report to Activity, and external file references with a stable path. These cannot be computed from the current store without either asking the worker to write them as ordinary artifacts/notes, extending the Coordinator contract upstream, or keeping a small Rill-side record. Each of those is a design decision with a cost in model turns if workers have to fill a form. The cheapest first version is to show what exists and use the report and deliverables as the evidence, not to force every thread into a new state machine.

The public web extension APIs available for such a view include `appView`, `workspacePage`, `thingPage`, `switchesPage`, `homePart`, `entryRenderer`, `SessionParts` and `usePageSlot` from `@earendil-works/pi-roam/v1/web` and its subpaths; standard components such as `RequestCard`, `HostedView`, `SessionFrame`, `StartComposer`, `StatusMark`, `TimeAgo` and `useHeld` come from the same public surface. A separate plugin can register its own page or home tile and use the ordinary `SessionWorkspace`, `SessionSummary`, request and `Results` data. It cannot read Coordinator's private `CoordinatorStore` tables directly as a stable interface; if it needs Coordinator's own thread summary, it must go through the Coordinator's declared thing contract, its public `look`-style read data, or an upstream change to expose the field. That boundary is why the implemented Activity view stays small and public-API based.

## Implemented Midi Rill Activity view

Midi Rill follows that recommendation with a small `rill.midi` app and sidebar link, shown while Coordinator is installed. It reads public facts only: coordinated workspace rows and the workspace's public summary through `RolePlaces` and `useWorkspace`, actionable questions through `RequestInbox`, threads through `SessionWorkspace`, report entries through `AgentConversation` on the Coordinator session, and deliverables from report `made` items. It renders the state the facts support: Waiting for you (with the native `RequestCard`), In progress, Stopped, Failed — outcome uncertain, Outcome uncertain, Report pending or missing or unavailable, Complete — reported, not verified, and Idle — no result yet. Each row links to its worker session, latest report, reported Roam deliverable and, where applicable, Guide and Stop actions through Roam's public session send and abort controls.

The native Coordinator interface remains authoritative for the workspace goal, Context, Resolve/Reopen and folded resolved history because those fields and the pending report queue are not exposed by Coordinator's public Web API. Rill does not read Coordinator's private store, add a task database or notification queue, or claim verification: Coordinator has no stored verification fact, so a reported completion stays marked not verified. External files remain text in reports. The [architecture](../../architecture.md#activity-view-for-coordinated-work), [CLI guide](../../cli.md#coordinator-plugin) and [evaluation](../../evaluation.md#midi-rill-activity) own the implemented behavior and its verified limits.
