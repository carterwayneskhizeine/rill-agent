# Coordinator architecture

This page describes the Coordinator plugin as its source is written at commit `88d1c893d393c38d6edfe4a3d3b209a8fb2a1213`, running on Pi Roam 1.12.0. Paths are repository-root files in `badlogic/pi-roam-coordinator` unless prefixed with `plugins/` or `src/`, which are under `apps/roam/` in the Pi repository.

## One plugin, three facets

Coordinator is one Pi Roam plugin named `badlogic.coordinator`. It has no runtime npm dependencies and no separate process. Roam loads `plugin.ts`, `contract.ts`, `server.ts`, `worker.ts` and `web.tsx` as facets of the host server, each session worker and each browser page.

| File | Host | Responsibility |
| --- | --- | --- |
| `plugin.json`, `plugin.ts` | Manifest and names | Declares plugin name, version and required built-ins (`pi.harness`, `pi.sessions`, `pi.coding`, `pi.transcript`). `coordinatorPlugin = plugin("badlogic.coordinator")` creates every name. |
| `contract.ts` | Shared schema | Declares `CoordinatorKind` (thing), `CoordinatedWorkspace` (workspace kind), `CoordinatorApp`, `CoordinatorToolsKind`, `Results` selection, `ReportEntry` and message shapes. |
| `server.ts` | Roam server | Serves `CoordinatorStore`, the coordinated workspace kind, the Coordinator thing, `Results`, report delivery and the agent tool switches. Starts the periodic sweep. |
| `worker.ts`, `thread-messages.ts`, `run-end.ts`, `history.ts`, `tools.ts`, `make-tool.ts`, `prompts.ts` | Session worker | Adds a prompt section and tools to the coordinator session, a one-line note tool to threads, records questions before the ask tool runs, reports each main-conversation run end to the server, and serves thread history to the server only. |
| `web.tsx`, `app.tsx`, `workspace-screen.tsx`, `panel.tsx`, `overview.tsx`, `context.tsx`, `home.tsx`, `settings.tsx`, `report-entry.tsx` | Browser page | Registers the workspace kind page, home tile, Coordinator settings, tool-switch settings, app view, thread header buttons, report renderer and tool cards. |
| `store.ts`, `threads.ts`, `reports.ts`, `standing.ts`, `own-session.ts`, `words.ts`, `turns.ts`, `run.ts` | Server support | Storage, thread operations, delivery and recovery, read models, coordinator session maintenance, text rules and the server-side request serializer. |

The plugin is installed from its Git repository, not from npm. `package.json` is `private: true`; `plugin.json` carries the plugin identity `badlogic.coordinator` and version `0.2.0`. Roam's plugin loader treats the directory as one plugin repository and builds its facets from the files above. It can be switched off and on like any non-required plugin; its `requires` list only controls switch prompts and startup expectations.

## How the pieces fit

```mermaid
flowchart LR
  subgraph Page["Browser page (web.tsx, app.tsx, overview.tsx)"]
    UI["Coordinator app<br/>chat + Threads + Context"]
    Tile["Home tile"]
    ReportView["Report entry renderer"]
  end

  subgraph Server["Roam server facet (server.ts, threads.ts, reports.ts, store.ts)"]
    Coord["Coordinator thing<br/>goal, session, limit, thread notes"]
    Store[("CoordinatorStore<br/>workspaces / notes / reports")]
    Sweep["Sweep every 60 s<br/>sweepOne -> deliver"]
    Sessions["Thread operations<br/>start, tell, stop, look, resolve"]
  end

  subgraph Worker["Each session worker (worker.ts, run-end.ts, tools.ts)"]
    CoordSess["Coordinator session<br/>coordinate tools + prompt"]
    ThreadSess["Thread session<br/>note tool + ask capture + prompt"]
    RunHook["GenerationTask.onRunEnd<br/>runEnded"]
  end

  subgraph Host["Pi Roam and Pi Durable"]
    Things["Workspaces, children, roles, requests"]
    Control["SessionControl<br/>send / answer / stop"]
    Gen["Durable generation runs<br/>and entry history"]
    Chord["Chord remote contracts<br/>and local stores"]
  end

  UI -->|"held Coordinator + child rows"| Coord
  Tile -->|"RolePlaces list"| Things
  ReportView -->|"entry data in transcript"| Gen
  Coord --> Store
  Sweep --> Store
  Sweep --> Control
  Sessions --> Store
  Sessions --> Things
  Sessions --> Control
  CoordSess -->|"chord: start, tell, stop, look, read"| Sessions
  CoordSess --> Gen
  ThreadSess --> Gen
  RunHook -->|"chord: ended(run)"| Coord
  Coord -->|"deferred reports"| Control
  Control -->|"followUp input"| CoordSess
  RunHook -->|"read entries"| Gen
  Store --> Chord
  Things --> Chord
```

Coordinator does not open its own database. Everything it owns is stored in one Roam plugin local store (`CoordinatorStore` in `store.ts`), while conversations, entries, tasks, workers and requests remain Roam and Pi Durable records.

## Shared names and objects

`contract.ts` defines four main objects.

- **`CoordinatedWorkspace`** is a non-leaf workspace kind. Its `make` input is `{ goal?, location?, private? }`. Its making hook in `server.ts` inherits model, location and view defaults from the nearest `SessionDefaults`, forces session sharing on (`shared: true`), and creates two fixed things in the same commit: a `SessionDefaults` thing and a `Coordinator` thing. A coordinated workspace opens with `CoordinatorApp`.
- **`CoordinatorKind`** is a thing with version 1 and `override: true`. Its state holds `goal`, `session` (the coordinator's own session id, or `null`), `limit` (maximum working threads) and `threads` (the caller's visible thread notes). Its methods are `setGoal`, `setLimit`, `setResolved`, `start`, `tell`, `stop`, `look`, `answers`, `messages`, `message`, `note` and `ended`. Ticks divide callers: people with Viewer/read, Participant/mark, Editor/configure; agents get coordinate only for the coordinator session and report only from their own session. The server implementation in `servers.ts` checks agent identity in `isCoordinator` and `resolve`.
- **`CoordinatorToolsKind`** is a tool-switches thing named "Coordinator tools" with one switch, `make`, controlled by the per-workspace or per-session switch value. It decides whether agents in a place get the `make` tool that creates another coordinated workspace.
- **`Results`** is a selection over `DocumentKind`, `WidgetKind` and `BoardKind`, depth `everything`, newest first. The Context tab reads this selection for the workspace.
- **`ReportEntry`** is a plugin entry kind carrying `{ thread, outcome, text, made? }`. The coordinator session transcript renders it with `ReportBody` in `report-entry.tsx`.

The `Brief` shape sent to `start` is `{ title, brief, words?, model? }`. `words` is the person's own text, passed unchanged only when the whole user message belongs to this one thread; `brief` is the task and is the last word for the thread (`briefText` in `words.ts` places the quoted words first and the task after them).

## Stored state

`store.ts` declares three versioned tables and one local store contract. The tables have evolved from version 1 to version 2 with `evolveTable`, so existing rows migrate in place.

| Table | Key and indexes | What one row holds |
| --- | --- | --- |
| `workspaces` (`Coordinators`) | key `coordinator`; index `by_session` | `coordinator`, `place`, `goal`, `session` (`""` until made), `making`, `limit`, `refusedAt` |
| `notes` (`Threads`) | key `(coordinator, session)`; indexes `by_session`, `by_here` | `line`, `resolved`, `started`, `givenAt`, `asking`, `said`, `taken`, `touchedAt`, `here`, `questions` |
| `reports` (`Reports`) | key `(coordinator, session, run)`; indexes `by_session`, `by_at` | `run`, `at`, `outcome`, `text`, `said` |

`threads.record` writes a thread row and one or more reports in one transaction. `delivered` deletes a report after its send succeeds. `forget` removes everything for a deleted session; `clear` removes everything for a deleted Coordinator thing. The local store contract also exposes `toldRoom`, which clears the pending room notice when a refusal has been answered.

The store is accessed from server code only and does not check callers itself; the Coordinator thing methods and other server functions do that first.

## The call chain from dispatch to report

1. **The coordinator agent calls a tool.** `tools.ts` defines tools under `badlogic__coordinator__coordinator` (verbs `start`, `tell`, `look`, `answers`, `read`, `message`, `stop`, `resolve`) plus a thread-only `note` tool. Tools use code mode, `scope: "main"`, and call the server through `chord(...)` with the Coordinator held for the `coordinate` tick.
2. **The server performs the thread operation.** `server.ts` dispatches each `CoordinatorKind` method to `threads.ts`. `start` runs inside `inTurn`, which serializes starts and tells for one coordinator (`turns.ts`). It checks the concurrency limit through `needRoom`, creates a child session with `makeWorkspace(Things, SessionWorkspace, { workspace: own.place, name: title, input: { shared: true, model? }, by: MAKER })`, writes a thread note (`started: true`, `givenAt`, first line, `touchedAt: BEFORE_ALL`) and sends the brief through `SessionControl.send` with request id `coordinator:start:<thread>`.
3. **The thread worker runs independently.** `SessionControl` is Roam's server-only remote on the target session's worker (`plugins/sessions/session-control.ts`). `send` places an input through the harness's normal submission path. The original tool returns `{ thread }` as soon as the input is placed; the coordinator does not wait for the thread's run.
4. **The thread finishes a run.** Durable's `GenerationTask.onRunEnd` hook calls `ending` in `worker.ts`. `runEnded` in `run-end.ts` reads the run's entries from the session's conversation, then `readRun` in `history.ts` extracts the final answer text, people's messages, question papers (`pi.things.request`) and settlements (`pi.things.reply`), whether work happened (`work`) and whether there is news (`news`). The worker calls the server's `ended` method through `chord` with this `Run` record.
5. **The server records and delivers.** `ended` in `reports.ts` checks that the thread is still a child of the coordinator's workspace, updates the thread row and inserts a pending report in one store transaction, then calls `deliver`. `deliver` reads pending reports in time order, verifies that the coordinator session is still at home and that the thread is shared and still in the workspace, calls `SessionControl.answer` to start the coordinator worker if needed, and sends the report text plus a `ReportEntry` with request id `coordinator:report:<session>:<run>` and `whenBusy: "followUp"`. After the send succeeds, it deletes the pending report row.
6. **The coordinator agent wakes.** The report is a normal queueable input to the coordinator session. If the coordinator is idle, a new model run starts; if it is busy, the input waits until the current run ends. The transcript renders it through `ReportBody`, while the model reads the plain report text from `text`. The coordinator can inspect the thread with `read`, `message`, `answers` or `look` and then `tell`, `resolve` or `stop`.

If the plugin was off, the worker died, or the thread was outside the workspace when a run ended, no `onRunEnd` hook reaches the server. The 60-second sweep in `reports.ts` sees a newer `touchedAt` than the last seen time, waits for the 30-second arrival window, and stores one `missed` report for the gap. It tells the coordinator when the event happened and which read call to use; it does not reconstruct the missing result.

## Sweep and coordinator session maintenance

`serveReports` in `reports.ts` registers a live background loop that runs `sweep` at plugin start and every minute. `sweep` pages through all Coordinator rows (`Coordinators.all`), and `sweepOne` does five things for one coordinator while its workspace is live:

1. calls `keepOwnSession` (`own-session.ts`) to make or recover the coordinator's own session if the stored id is missing, or the session was deleted for good; an archived or moved session is left alone and waits until it returns;
2. reads the live child sessions with `sessionsAt` (`standing.ts`) and the thread rows with `rowsOf`;
3. if a session's row says busy but no worker process exists, calls `SessionControl.answer` once so that a worker can start and report its real state (`refreshed`);
4. marks stale `here` flags and creates a missed report for a quiet session whose `touchedAt` moved after the last seen time (`missed`);
5. calls `deliver` for any waiting reports and, when reports made room, the one-time room notice.

`Turns` (`turns.ts`) is an in-memory promise chain keyed by coordinator, thread or delivery key. It serializes store updates and delivery within one server process so that a start sees what the previous start wrote and two deliveries cannot race on the same rows.

## Roam, Durable and Chord surfaces used

| Surface | Where Coordinator uses it | What it relies on |
| --- | --- | --- |
| Roam `v1` contracts | `contract.ts`, `server.ts`, `threads.ts`, `reports.ts`, `worker.ts` | Workspace kinds, things, roles and ticks, `Workspace.children`, `Things` and `ThingsList`, sessions, `RequestOutcomeOf`, `SessionRemoved`, environment machine checks, selections and entries. |
| `v1/server` | `server.ts`, `threads.ts`, `reports.ts`, `own-session.ts` | `thingServer`, `workspaceServer`, `makeWorkspace`, `serveSelections`, `ServerRuntime`, `run` root scopes, `setRowFacts`, `nearestDefaults`, `SessionRemoved`. |
| `v1/worker` and `v1/worker/harness` | `worker.ts`, `tools.ts`, `thread-messages.ts` | `chord`, `hook`, `GenerationTask`, `ToolTask`, `Conversation`, `gen` harness parts (`thingHarness`, `switchedTools`, `switchesTools`, `getThingWith`, `answered`, `defineTool`), `SessionHarness`, `SessionSettings`, `defineExtension`-style prompt sections. These are Roam's re-exports of Pi Durable and Pi harness APIs; Coordinator does not import `@earendil-works/pi-durable` directly. |
| `v1/sessions` | `threads.ts`, `reports.ts`, `standing.ts`, `own-session.ts`, `server.ts` | `SessionWorkspace`, `SessionControl.send/answer/stop`, `SessionSummary`, `SessionDefaults`. |
| `v1/web` and `v1/web/*` | `web.tsx`, `app.tsx`, `overview.tsx`, `settings.tsx`, `home.tsx` | `appView`, `workspacePage`, `thingPage`, `switchesPage`, `entryRenderer`, `SessionParts`, `homePart`, `PageConnection`, `RequestInbox`, `HostedView`, `SessionFrame`, `StartComposer`, `Settings`, `useWorkspace`, `useHeld`, `useAction`, `useLinks`, `useMessages`, `usePageSlot`. |
| Chord | Every server/worker boundary | The plugin defines one remote contract (`ThreadMessages` in `own.ts`) on each session worker for the server only, and calls server thing methods through `chord`. Its local store uses Roam's query/transaction wrappers over Chord stores. |

The Coordinator source imports only `@earendil-works/pi-roam/v1*`, React/Elanor packages and files from its own repository. It does not import another plugin's private files. The only cross-plugin tool mentioned in its prompts is `pi__agent_to_agent__messages`, which is optional text guidance and not a code dependency.

## Static compatibility with Pi Roam 1.12.0

Coordinator's `package.json` declares `@earendil-works/pi-roam` `^1.12.0` as its peer range, and its `plugin.json` requires `harness`, `sessions`, `coding` and `transcript`. The installed 1.12.0 npm package contains every subpath used by the source: `v1`, `v1/server`, `v1/worker`, `v1/web`, `v1/web/*`, `v1/sessions`, `v1/harness`, `v1/coding`, `v1/transcript`, `v1/canvas`, `v1/html-widgets`, `v1/markdown-documents`, `v1/environments`, `v1/server/sessions`, `v1/server/environments`, `v1/server/harness`, `v1/worker/harness`, `v1/web/sessions`, `v1/web/coding`, `v1/web/home`, `v1/web/transcript` and `v1/web/harness`.

A temporary copy of the plugin files, linked to the installed 1.12.0 package's declarations and dependencies, type-checked without errors against those declarations using TypeScript 7.1.1-rc with `--noEmit`. An offline `pi-roam plugin check` run on the same temporary stage reported only manifest-metadata findings caused by the staged test package file (missing README, package version and description mismatch, peer/dev dependency description), not source or import errors. The Rill 1.12.0 patch changes discovery, MCP file sources, folder listing and the Durable Node environment; it does not change the session, harness, web or store contracts Coordinator imports. This is static evidence only; runtime loading and behavior on the patched server remain to be checked in an isolated rehearsal.

One API detail matters for later upgrades: Coordinator uses the `own` callback of `switchesTools` and builds one `make` tool whose execute closure reads the session's current objects through a captured function. Both exist in 1.12.0. The upstream tool-switch worker implementation changes after 1.12.0, so a future Pi Roam upgrade must rerun the type check and `plugin check` before switching.
