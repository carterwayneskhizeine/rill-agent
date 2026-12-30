# Workspaces, permissions and isolation

Coordinator runs inside Pi Roam's workspace and session model. It does not introduce its own user system, sandbox, filesystem boundary or tool permission layer. This page separates the access rules that Roam and Coordinator enforce in code from the behaviour their prompts merely ask for, and then places the optional Projects and Approvals plugins next to them.

## Place roles and Coordinator ticks

A coordinated workspace is an ordinary Roam place with roles. Its eligible people have a role on the place: Viewer, Participant, Editor or Admin, with the usual inheritance through the workspace tree. Coordinator adds five **ticks**, declared in `contract.ts` and enforced on the server through Roam's `Gives` and thing method checks:

| Tick | Who can hold it | What it gives |
| --- | --- | --- |
| `read` | People at Viewer or above | `goal`, `session`, `limit` and the caller's visible `threads` list |
| `mark` | People at Participant or above | `read` plus `setResolved` on a thread |
| `coordinate` | Agents only, at Participant or above | `mark`, `start`, `tell`, `stop`, `look`, `answers`, `messages` and `message` |
| `report` | Agents only, at Participant or above | `read`, `note` and `ended` |
| `configure` | People at Editor or above; agents at Admin | `mark`, `setGoal` and `setLimit` |

The agent ticks are not grants a person can hand to any agent. `isCoordinator` in `threads.ts` requires an agent caller, that the caller's session is the Coordinator thing's own `session`, and that the session is at its home in the coordinated workspace. `threadAt` accepts only an agent whose own session is a non-Private thread in that same workspace. `note` and `ended` therefore only act on the calling session's own identity; a worker cannot report for another session, and a thread cannot call `start`, `tell`, `stop` or `look`. `resolve` accepts a person with `mark` or the coordinator agent. The server checks these conditions, not the prompt.

People with Viewer role can read the thread list and open sessions they can see; by the sessions' own rules they cannot write into the coordinator or thread conversations. A Participant can write to those sessions and answer their questions. A Guest added only to one thread holds the Coordinator object through that thread and receives `null` for the Coordinator's goal, session, limit and other threads (`readRow` in `server.ts`); the guest still sees their own thread. An Editor can change goal and limit and can create a coordinated workspace (`make.atLeast = editor`).

## What a worker inherits

`workspaceServer(CoordinatedWorkspace)` in `server.ts` creates the workspace with its own `SessionDefaults` and a Coordinator thing containing the first `SessionDefaults`. The defaults carry the model, the nearest session defaults' `location` when none is chosen, `shared: true`, and `opensWith`. A thread created by `start` calls `makeWorkspace(SessionWorkspace, { workspace, name, input: { shared: true, model }, by: MAKER })`. Consequences:

- A thread inherits the workspace's model and location defaults unless `start` names a model. The location is a Roam machine or a folder on a machine. When a person makes the workspace with a location, `server.ts` checks the caller's access to that machine or folder and records the placed location. A worker may also move itself with the normal session configure tool if its session is allowed to use another machine (`prompts.ts` mentions `pi__sessions__session__configure`).
- Every thread is a normal Roam session with those defaults. Coordinator does **not** narrow the tool set, disable shell or network use, set a working-directory jail, or add an approval gate. The worker gets the ordinary session tools, Skills, project instructions and MCP sources that Roam makes available to a session in that place.
- `MAKER` is a plugin maker with no person role. Session ownership stays with the people who have roles on the workspace; the plugin does not impersonate a person.
- The workspace `private` input and a session made Private affect visibility, not filesystem permissions. A Private thread is hidden from the coordinator and from other sessions: `threadAt` rejects it, `standing()` excludes it from the coordinator's limit unless the coordinator started it, and its own prompt is `privateText` rather than `threadText`. Its worker still shares the workspace's folder and, if it is a normal thread, sees the workspace goal. A Private session is not a separate sandbox and does not hide its files from another session that can read the same folder.

The session's role and tool choices come from Roam, not from Rill. In particular, the four Rill CLI permission modes (Ask for approval, Approve for me, Full Access, Read Only) are implemented in the Rill CLI process and its Bubblewrap-backed Bash tool; they do not travel into Midi Rill sessions. Midi Rill workers must be judged by Roam's tool and workspace rules and by whatever Midi Rill's own session policy allows, not assumed to have the CLI's sandbox or approval prompts.

## Shared folder, worktrees and concurrency

The prompt in `prompts.ts` tells a thread: "Other threads share this workspace's folder. To change code in a git repository, work in a git worktree of your own." That is advice, not an enforced workspace boundary.

```mermaid
flowchart TB
  subgraph People["People and roles at the place"]
    Viewer["Viewer<br/>read only"]
    Participant["Participant<br/>writes, answers, mark resolved"]
    Editor["Editor<br/>configure goal and limit"]
    Guest["Guest of one thread<br/>sees only that thread"]
  end

  subgraph Agents["Agent identities"]
    Coord["Coordinator agent<br/>own session in this place"]
    Thread["Thread agent<br/>own child session"]
    Other["Any other session or agent"]
  end

  subgraph Server["Coordinator server checks"]
    Gate["isCoordinator, threadAt, roles<br/>ticks: read, mark, coordinate, report, configure"]
  end

  subgraph Machine["Workspace machine and folder"]
    Folder["Shared workspace folder<br/>all threads read and write here"]
    WT["Optional git worktree<br/>chosen and made by the agent"]
    Outside["Other folders and machines<br/>allowed by session location and tools"]
  end

  Viewer --> Gate
  Participant --> Gate
  Editor --> Gate
  Guest --> Gate
  Coord -->|"coordinate tools for own session"| Gate
  Thread -->|"note and ended for own session"| Gate
  Other -->|"refused: no coordinator identity"| Gate
  Gate -->|"start creates child session"| Thread
  Thread --> Folder
  Thread -.->|"prompt asks for a worktree<br/>not enforced"| WT
  Thread -.->|"session location and tools"| Outside
  Folder --> WT
```

Facts that matter for concurrent work:

1. **Two threads can change the same checkout at once.** Nothing in Coordinator locks files, gives each thread a separate directory, or detects a conflicting edit. A shared folder means the second write can overwrite or conflict with the first. Two workers in the same git checkout can also fight over the index and current branch.
2. **A worktree is a convention the agent may follow.** A worker that runs `git worktree add` gets a separate checkout on its own branch, but Coordinator neither creates it nor checks it nor removes it. `Projects` is the plugin that provides worktree tools, described below. If two agents choose the same branch name or the same worktree path, they can still collide.
3. **Changing files is not a security boundary.** A worktree on the same machine under the same operating-system user has the same access to files, network, credentials and running programs as the main checkout. Separating edits reduces conflicts, not risk.
4. **Location moves the worker, not the data boundary.** Session location lets a worker work on another machine or folder that the session is allowed to use. The coordinator's limit still counts sessions in the place, but data on that machine is governed by that machine's folder and tool access.

### Projects

`pi-roam-projects` (`benv.projects` 0.7.0, commit `c2d524ef68f2aff81c7c5ea6667378456095a739`) is a separate plugin. It shows a project panel and adds agent tools including `make_worktree` and `remove_worktree`; its worktree paths live under a `$HOME/.pi-projects` area (static reading of `src/agents/worktrees.ts`). Its own "threads" are subagents inside the same session worker, not Coordinator's child sessions, and Projects does not import Coordinator or expose a Coordinator-specific contract. There is no code in Coordinator that calls Projects and no code in Projects that knows about Coordinator threads. They can coexist only in the sense that a worker in a Roam session with both plugins available may choose the Projects tool to create a worktree; whether that tool is switched on for a Coordinator-created thread depends on the Projects and tool-switch configuration and has not been run. The `$HOME` that Projects resolves under Midi Rill's isolated environment also needs checking: if it lands inside the Rill data directory, that is not a user project location and should be redirected or avoided.

## Approvals and the gap between prompt and permission

`pi-roam-approvals` (`badlogic.approvals` 0.1.0, commit `47f8021a68c45a46e781feae5b3eb418a4457069`) is a separate plugin that intercepts Bash tool calls `beforeTool`. It stores allow, ask and deny rules, raises an approval request when the rule says ask, parks the call in a way that can survive a restart, and resumes or refuses it when a person answers. It does not sandbox commands, and its own README says it is not a sandbox. It does not gate file edit tools, MCP calls, browser actions or arbitrary network tools outside the Bash tool. It also has no license file or package license field, which is a redistribution question to settle before bundling it.

If it is installed and active for a session, it can answer "may this worker run this specific Bash command now?" A worker that needs approval becomes a waiting request in its thread; the person sees the card, not the coordinator. Coordinator itself has no approval policy, no rule store and no auto-approval. Its only input validation is schema validation and its role/identity checks. Without an approval plugin or a harness policy, nothing asks before a worker runs a permitted tool.

Coordinator 0.2.0 also treats a tool-permission request card like an ordinary worker question when it reads a run end, so a settled permission card can leave the report waiting as if a question were still open. Upstream pull request 1 changes that lookup to read each request's type and status, but it is open and unmerged and is not applied here. Midi Rill bundles no approvals plugin. The Step 2.2 acceptance installed no approval plugin: workers ran write and Bash tools under the ordinary Roam session permissions and one worker asked an ordinary `pi__things__workspace__ask` question through the native request card. See the [cooperation evaluation](../../evaluation.md#midi-rill-coordinator-cooperation).

## Rill-specific risks and the boundary with the CLI

| Area | Current behaviour | Risk or decision for Rill |
| --- | --- | --- |
| Tool authority | Roam session toolset; Coordinator only restricts its own thing methods and its own agent tools | A Rill worker can use whatever Roam allows, not the CLI's four modes. Rill must define and show a Midi session policy separately; do not claim CLI sandbox parity. |
| Filesystem | All threads share the workspace folder; worktree is a prompt instruction | Concurrent edits collide. If isolation is required, Rill needs an enforced per-thread directory/worktree step, not only a prompt. |
| Command approval | Only if an approval plugin is installed; Bash only; no sandbox | Decide whether Midi Rill ships approvals and with which rules, including the missing license. |
| Machine location | Workspace or session can use another allowed machine/folder | A worker is not confined to the place folder. Rill should limit available machines or make the location visible in Activity. |
| Private sessions | Visibility only; same shared folder; goal may still be in the prompt | Treat Private as conversation privacy, not data isolation. Do not store secrets in a shared workspace folder. |
| Coordinator identity | Server checks the coordinator session and thread session | Good: a thread cannot coordinate. Keep the checks on the server side and do not replace them with prompt rules. |
| Plugin code | Coordinator runs with the same authority as other Roam plugins and can add sessions, prompts, tools and web pages | Install only reviewed code and pin a reviewed commit for the Midi profile. Rill's install and upgrade path must verify it. |
| Rill data separation | Midi Rill uses its own profile and data directory | Workers must not open the Rill CLI's SQLite database or configuration. The integration design keeps Coordinator in the Roam profile, not in the CLI database. |

The safe reading is straightforward: Coordinator gives you coordination, not confinement. The project folder and whatever the worker's session can reach are inside the worker's reach. If Rill needs "this worker may edit only its worktree, may not push, may not reach another machine, and must ask before a destructive command", that policy has to come from an enforced Roam or Rill mechanism or a separate approval plugin; putting it in the thread prompt would not enforce it.
