# Rill terminal

This guide documents Rill CLI and its saved records. The [global terminal command](phase.md#global-terminal-command-and-permission-modes-complete) starts chat in the current directory and the [permission modes](#permission-modes) control workspace actions. Midi Rill is the complementary Pi Roam-based application, with its own management command and interface.

## Midi Rill

The fixed Main chat is private. A shared Roam workspace receives no personal context even when only the owner is online. Reflection defaults to the current chat model. Set `RILL_REFLECTION_MODEL` to an available model ID on the same provider to change the background model. The CLI shares Rill's identity and has no access to Midi memory through its prompt.

### Private memory destinations

Configure the destination in Memory under Manage. A GitHub HTTPS URL ending in .git requires an authenticated GitHub CLI that confirms private visibility and administrator access. A local file URL must point to an owner-controlled bare repository under a private parent. Rill checks the effective push URL before transfer. Keep Git credentials out of the URL. An unverified destination stops automatic pushes while local history remains available. A portable backup can select only a previously approved destination that passes verification again. Forgetting filters active history views and leaves underlying Git objects intact.

### Memory files

Open **Memory** in the Coding sidebar. Memory is one private store for all existing and future private Owner chats under `~/.rill/memory/<owner hash>/`. The store is a Letta MemFS v2 tree with a local Git repository for versions and history; it is never part of the public Rill repository and an optional private remote receives background pushes. The page is one dual-pane workspace with a compact top bar showing **Rill's memory**, **Memory limits** and the **Graph** / **Files** switch for the left pane. Desktop panels start at equal width and a draggable, keyboard-adjustable divider sets their widths; double-clicking the divider resets it.

- **Left pane.** **Graph** is the default and draws active root and external files from their real relative links, grouped by folder, plus read-only Skill nodes from the discovered list. Nodes are distinct by kind and size by file length; each group has a non-overlapping box with label-aware placement. On first display nodes settle from shuffled positions while the graph fades and scales in, and reduced-motion settings skip the animation. Hover shows details, dragging moves a node inside its group, the background pans, and buttons, keyboard `+`/`-`/`0`/arrows, the wheel, double-click and two-finger pinch zoom around the pointer or view center within 0.12–2.4; reset fits the current panel. The bottom-left legend shows Nodes, File length and Map. **Files** switches only the left pane to **Core** cards (`human.md`, `persona.md`, `MEMORY.md`) and an **External** folder tree with each folder's `MEMORY.md` index; the search box matches names, paths and contents, including Chinese text. The left pane keeps its graph view, selection and search when switching between the two views.
- **Right pane.** With no file selected, **Recent memory changes** shows a real Git activity calendar for the last six months (26 weeks in local time), a commit timeline and the selected commit's subject, author, time, SHA with copy action, changed files and before/after line diff. Clicking a graph node or file replaces only the right pane with that file's detail and keeps the left pane on Graph or Files; clicking the selected node or empty graph space returns to the overview. A selected file shows its title, character count, description, Markdown body with tables, code and internal links, and fixed bottom-right **Edit (Ctrl+E)**. The **Memory** / **History** switch shows either the document or its real Git commits and diffs. **History** offers **Undo this change** and **Restore this version**, which write a new owner commit; a restore that would bring back forgotten content is refused with the reason. Skill nodes show read-only name, source and description without file content or editing.
- **Editing and file actions.** Edit exposes name and description where allowed, the Markdown textarea, **Save**, **Cancel** and **Reset** (also Ctrl+S; Esc cancels). Leaving a dirty editor asks **Save**, **Discard** or **Cancel**; Cancel keeps the draft and selection, and a version conflict or failed save keeps the draft in place. The compact **⋯** menu holds Rename and Delete for external non-index files only; root files and folder indexes are protected, and Delete confirms that the file becomes forgotten while old Git commits may still contain it.
- **Memory limits.** The **Memory limits** dialog keeps **Pause automatic learning** / **Resume automatic learning**, **Refresh**, storage and Git status, **Export backup**, **Choose backup** with **Restore backup**, **Delete all external memory** and the private **Git remote** setting. It shows file counts, pending chats, push state and the latest summary's model, duration and token usage.
- **Narrow screens.** At 390 px the page shows one pane at a time. **Graph** is the default left pane; tapping a node opens a standalone detail, **Back** returns to the current Graph or Files view with the graph view, selection, search and draft intact, and **Changes** opens the overview with its own **Back**. The **Graph** / **Files** switch stays available.

There are no routine approval cardsThere are no routine approval cards, reviewer choices, scope lists, record pinning or **Review now** button. Automatic learning and reading are on by default for private Owner conversations; shared, guest and other-account conversations receive no private memory. Explicit requests to remember, correct or forget in chat take effect immediately through the conversation's memory tools. Reflection reviews new private turns after a quiet period and writes validated Markdown changes with evidence, time and source entry. Every accepted change creates a Git commit with the owner's global Git identity; a configured private remote receives a background push with bounded retries, so a push failure never blocks chat or saving. Pausing blocks memory use and automatic learning without deleting files; resuming wakes pending chats to catch up. A model failure leaves the batch pending for a later retry and never reports false success. See [memory behavior](behavior.md#memory-and-preferences) and the [personal memory design](reference/long-term-memory/reflection-design.md).

**Export backup** downloads the active files in format `rill-memory-backup` version 2 with tombstones, old-path aliases, legacy IDs and a safe Git remote URL, without credentials, sessions or run history; store it privately. Restoring merges files by path, rebuilds folder indexes, skips content blocked by forgetting, keeps files created after the backup and writes a new owner change and commit for each restored file. A whole-directory backup of `~/.rill/memory` includes the Git repository and is used for server rollback. Forgetting removes the active external file and keeps tombstones that block recreation from old chats, late summaries, migration, manual edits, undo, Git restores or backup restores; it does not rewrite Git history, so older commits and copies already pushed to the remote can still contain the forgotten text. It also does not erase old chat messages, previously exported backups or requests already sent to a provider. Old assistant answers, stale memory results and stale compaction summaries are withheld from later requests, but old user messages and unrelated text can still contain old information. Start a new chat if that history should not be sent again.

Install the [official npm application](https://www.npmjs.com/package/@earendil-works/pi-roam) separately on Linux. Check the current Node requirement before installing. The [installation check](evaluation.md#midi-rill-installation) records the tested release.

```sh
npm view @earendil-works/pi-roam version engines bin
npm install -g --prefix "$HOME/.local/share/rill-midi" @earendil-works/pi-roam
./rill midi --version
./rill midi paths --json
./rill midi status
```

The launcher selects `$HOME/.local/share/rill-midi/bin/pi-roam` and verifies its npm target. It runs a verified staged copy of the release with the repository's version-independent [adaptation rules](../patches/pi-roam/adaptation/README.md); `./rill midi patch status` reports whether that copy is current, and `./rill midi patch apply` builds it without changing the official package. Use `./rill midi paths` for readable output. A stopped instance reports `not running` and exits with status 1.

Run `./rill midi start --port 42705` for a background server or `./rill midi server --port 42705` in the foreground. The port flag is optional. Roam chooses the port when omitted on first start. Check `./rill midi status` for the actual port. Use `./rill midi stop` or `./rill midi restart` with optional `--wait SECONDS`. Restart also accepts the port. The launcher supplies the loopback address and [private profile](architecture.md#rill-data-directory). It suppresses Roam's automatic owner links, including foreground startup output.

From Windows PowerShell or Termux with OpenSSH, replace HOST with the server address or SSH alias. Use the port from status in both positions. Keep this connection open while using the browser.

```sh
ssh -o ExitOnForwardFailure=yes -N -L 127.0.0.1:42705:127.0.0.1:42705 root@HOST
```

In a separate private SSH terminal on the server, run `./rill midi login --link` from the repository. Roam can start a stopped server during login. Open the printed link on the device running the tunnel. The link grants owner access once and expires after ten minutes. Keep it out of recordings, logs and messages. The launcher refuses redirected login output. Request a fresh link through Rill whenever needed.

Check that your profile shows Owner. On Home, look under Models for OpenCode Go. If the provider is absent, choose Add provider, select OpenCode Go and enter the API key in Roam's credential form. Use Session defaults to choose the model for new conversations.

Open Coding and choose New. Keep **Work without a project**. Click the model name beside the message box and select **DeepSeek V4.1 Flash 1214** under **OpenCode Go** (`deepseek-v4.1-flash`). Send a message to create the session. To read a file, give the full server path of an authorized file and ask for a single `read`. Expand **Read a file** and then the filename to inspect the result. Reopen the conversation from the sidebar after reconnecting or restarting.

The launcher enables native project instructions, Skills and MCP within approved roots. The [project access policy](reference/pi-roam/project-access.md) lists the roots, the ordered Skill directories and the `.pi` exclusion; opening a project or its folder picker does not read project `.pi`. A Settings MCP server connects through Roam's native transport and appears in the Code Mode namespace. A request to read one file does not restrict the worker's operating system permissions.

### Environment and local tools

Midi Rill runs with the launching process's environment. The launcher keeps the user's PATH, exported API keys, proxy variables, locale, version-manager variables and development-tool settings, and changes only what Rill owns: the private profile `HOME`, XDG directories, `TMPDIR`, `NODE_COMPILE_CACHE` and `PI_ROAM_DISCOVERY`. It removes inherited `PI_*` variables so another Pi or Pi Roam configuration cannot change the profile or discovery, and removes `NODE_OPTIONS` because Rill controls the Node runtime. Roam's server, session workers, Bash commands and MCP child programs receive this environment. Launcher errors and startup output never print environment values.

An interactive terminal launch inherits the shell's exports. A systemd service does not read those exports; give it the intended environment with `Environment` and `EnvironmentFile`. For example:

```ini
[Unit]
Description=Midi Rill server
After=network.target

[Service]
Type=simple
WorkingDirectory=/root/Code/rill-agent
Environment=HOME=/root
Environment=PATH=/root/.nvm/versions/node/v26.15.1/bin:/usr/local/bin:/usr/bin:/bin
EnvironmentFile=-/root/.config/rill-midi/environment
ExecStart=/root/.local/bin/rill midi server --port 42705
Restart=on-failure

[Install]
WantedBy=default.target
```

Keep the environment file private and write one `NAME=value` pair per line. After changing it, run `systemctl --user daemon-reload` if the unit changed and `systemctl --user restart rill-midi`. Services started from the systemd unit use only the unit's environment; services started from a terminal or a persistent terminal session use that session's environment.

Tavily CLI reads `TAVILY_API_KEY`, or a login stored in `~/.tavily/config.json` under its `HOME`. Rill passes an exported `TAVILY_API_KEY`. If it is not exported, the launcher reads only `api_key` from a private, owner-only `~/.tavily/config.json` in the owner's real home and supplies `TAVILY_API_KEY` to the Roam process tree, so `tvly login --api-key` keeps working without the key entering a conversation. OAuth-only configs and other credential stores are not copied. `tvly auth --json` reports the source without the key. Native `pi.shell-env` remains disabled; it is a server-side follower of login-shell variables for model-provider keys, not a general tool environment channel.

### Primary conversation

With the server running, `./rill midi rill install` deploys or updates the bundled `rill.midi` plugin. The launcher stages the source and [logo](assets/rill-logo.png) under the private profile, replaces its folder at `plugins/rill-midi` and runs Roam's Apply. Apply includes other pending plugin changes, so check `./rill midi plugin list` first. Confirm that `rill.midi` reports `on`. Use `./rill midi rill off` and `./rill midi rill on` to disable and re-enable it independently.

In Coding, click **Main chat** beside the Midi Rill logo in the sidebar. The fixed **Rill** entry sits outside the ordinary session list; the first click creates the owner's private main chat, and later clicks reopen the same usable session even from a second client or after a restart. An old private primary chat selected before this entry existed is adopted once with its session ID and messages. Renaming, archiving or deleting the main chat retires it, so the next click creates a replacement named **Rill**; renamed and archived chats remain in their normal places. The old **Set as main chat** star control is removed, and ordinary rename, archive and delete actions still work. Disabling the plugin hides the entry and leaves saved conversations intact. Server callers can resolve the current main chat through the `main-chat` remote, which returns an explicit state when no usable session exists.

### Roam plugins

Pi Roam is the sole plugin manager. Rill forwards these commands to the staged upstream executable with `--dir` set to the Rill profile and the same profile environment as the server, preserving Roam's preview, confirmation, dependency checks, errors and exit status. There is no Rill allowlist, catalog or repository layout requirement.

```sh
./rill midi plugin install <source> [--yes]
./rill midi plugin list [--json]
./rill midi plugin sources [--json]
./rill midi plugin check-updates [--json]
./rill midi plugin update [<source>]
./rill midi plugin on|off <plugin-name>... [--only]
./rill midi plugin remove <source>
./rill midi plugin retry <source>
./rill midi apply
```

A source can be a Git repository (`git:github.com/cad0p/pi-tree-navigator`), an npm package (`npm:<package>`), a local folder, or a repository containing several plugins. Native Roam copies remote sources into `plugin-copies/` and links them from `plugin-sources/`; a local folder source is linked directly, so keep that folder available. Installation without `--yes` stays interactive with the native preview. Mutating commands that need it restart a systemd-managed service through `systemctl --user` or a terminal-started instance through Roam, and `apply` includes other pending native plugin changes. The native Web plugin manager and these commands use the same Roam source records and switch state, and both survive restart. List, source and update queries require the server; installs, switches and removals run through the native command paths.

Third-party plugin code executes inside the user's container with the service account's permissions and can read the process environment, including exported API keys. The container is the isolation boundary; external services remain responsible for authorizing and authenticating commercial data access. Source, license and permission details from native Roam are information, not a sandbox. Not every Pi CLI extension is a Roam plugin. Keep the Rill-owned `rill.midi` plugin separate: use `./rill midi rill install|update|on|off` for its bundled source, and `./rill midi plugin on|off rill.midi` equivalent native switch commands.

The legacy registry is migrated without moving plugin copies or changing native source links. Roam's source links and copies are authoritative. The profile guard accepts native direct-child `plugin-sources` symbolic links to `plugin-copies` or to a local folder, keeps rejecting other profile links, hard links and `.pi` entries, and accepts native `plugin-copies` content. Backups preserve internal links relative to the restored profile, keep external local-folder links as recorded dependencies without copying or following them, and report whether each external folder is available after restore. The [architecture](architecture.md#managed-roam-plugins) owns the rules and the [reference notes](reference/pi-roam/plugins-and-skills.md#managed-plugin-installation) describe native behavior.

Legacy Rill installations may contain `.rill-managed-plugins.json`. When the recorded native source links exist, launch migration renames that file to `.rill-managed-plugins.migrated.json` and preserves native sources, switches, copies and stored plugin data. Install and update plugins using their native sources.

### Upgrades and recovery

```sh
./rill midi upgrade --check
./rill midi upgrade
./rill midi rollback
./rill midi rollback --backup ID
```

`upgrade --check` queries the published npm release, stages and verifies a candidate under `~/.rill/midi-upgrade/staging`, checks Node, public interfaces, the version-independent adaptation rules against the candidate and the Rill plugin, runs Roam's native `plugin check` for every installed plugin source, runs a disposable rehearsal that installs those source copies into a throwaway profile and confirms the native plugin load of `rill.midi` and every installed plugin, and prints one `ok` or `FAILED` line per area. It never changes the active installation, profile or running service. A failed check exits with status 1 and reports the affected check or adaptation rule. When the latest npm release matches the installed version, both upgrade commands run an independent reinstall verification and state that no cross-version migration ran.

`upgrade` repeats those checks, stops the Midi Rill service through its service manager, writes a verified private backup under `~/.rill/midi-upgrade/backups/<backup-id>` including the official and staged programs, current adaptation rules and marker, native plugin source links and copies (internal copies and external local-folder dependencies recorded separately), profile snapshots, Rill plugin, Skills and matching vault keys, switches the official and adapted installations together, starts the candidate on the same port, and checks HTTP, service status, database integrity and every installed plugin. A rejected candidate or a failure before switching leaves the running version unchanged. A failure after switching stops the candidate, archives its state under `~/.rill/midi-upgrade/archives/failed-*`, restores the backup and restarts the previous service. Success prints the backup path; the backup remains until the owner removes it. A systemd user unit is stopped, started and restarted with `systemctl --user`; a temporary profile without a service unit uses Roam's native start.

`rollback` verifies the selected backup before stopping the current service, preserves the post-upgrade profile under `~/.rill/midi-upgrade/archives/preserved-*`, restores the saved programs, adaptation, native plugin links and copies, Rill plugin, profile, Skills and matching vault key, reports any external local plugin folder that is unavailable, checks database integrity, and restarts the service when it was running. If an upgrade was interrupted before switching, rollback clears the transaction and keeps the previous installation. Use `--backup ID` to select a backup directory by name. A lock and transaction record in `~/.rill/midi-upgrade` prevent concurrent upgrades and rollbacks; while a transaction is incomplete, ordinary `rill midi` commands refuse to run and name the rollback command. The [release procedure](reference/pi-roam/upgrade-and-maintenance.md#release-procedure) describes backup scope, compatibility rules and restore conditions.

A code or script change is complete only after the relevant tests and checks pass and the change is applied to the formal port 42705 service. Preserve the profile, update through the upgrade path or launcher, restart the service through its actual service manager (`systemctl --user restart rill-midi` for the `rill-midi` user unit or `rill midi restart` for a terminal-started service), and verify the port, status, loaded plugins, loopback HTTP response and public hostname. If deployment fails, restore the last working version with the backup and `rollback` and report the actual state.

## Global launcher

Install the repository launcher on your PATH by linking it into an existing PATH directory, for example:

```sh
ln -s /path/to/rill-agent/rill "$HOME/.local/bin/rill"
cd ~/Code/Project
rill
```

With no subcommand, `rill` starts the [interactive terminal](#interactive-terminal) locally in the current directory with the saved model and provider settings and the [default read-only launch state](#permission-modes). Extra flags pass through: `rill --trust-project --allow-all` starts in Full Access in the current directory, and `rill --permissions ask` selects Ask for approval. Supplying `--workspace DIR` overrides the current directory. Plain `rill`, `rill chat` and `rill model` run in their own process with Pi native session files and do not connect to an app server. The launcher keeps `rill chat`, `rill model`, `rill app-server daemon start|status|restart|stop`, `rill task` and `rill midi`; the old `rill runtime` name remains only as a compatibility message, and `rill runtime stop` maps to an explicit forced app-server stop. Pass `--daemon` to `rill chat` or `rill model` only when the [app server](#app-server-daemon) is already running. It runs Rill's own client, never needs a running Roam server, and does not invoke the upstream Pi CLI or read `~/.pi`.

## Independent terminal

The [launcher](../rill) uses Bash, GNU realpath and Node with native TypeScript support. From the repository root, install the dependencies and supply the DeepSeek key through the environment. The example hides input and keeps the key out of shell history.

```sh
npm install --no-package-lock
read -rs -p 'DeepSeek API key: ' DEEPSEEK_API_KEY
echo
export DEEPSEEK_API_KEY
./rill model 'Reply with exactly RILL_OK.'
```

The default model is `deepseek/deepseek-flash`. Run `./rill model --list` to see the Pi AI catalog. Choose an API-key model with `--model provider/id` or set `RILL_MODEL`. The flag takes precedence. Both clients follow the same [key lookup rules](#provider-keys-and-thinking). For example, with `ZAI_CODING_CN_API_KEY` set, run this command.

```sh
echo 'Reply with exactly RILL_OK.' | ./rill model --model zai-coding-cn/glm-5.3-flash
```

Each `rill model` invocation runs one turn. By default, Rill starts with no conversation history and saves no transcript. Rill streams model text to stdout and writes a JSON summary to stderr. Press Ctrl+C to cancel. See [reading the result](#reading-the-result) for exit codes.

With no workspace, Skills or MCP server, the model can only call `echo`. Try a synthetic value.

```sh
./rill model 'Call the echo tool once with value RILL_42. Reply with only the tool result.'
```

Look for `RILL_42`, `modelCalls: 2`, `toolCalls: 1` and a normal stop.

## Provider keys and thinking

Start `./rill chat --workspace /path/to/project` without a key and enter `/login`. Filter the provider list, select a provider with Enter and paste the key only when the hidden input appears. Press Enter to save or Esc to cancel. Repeat to replace that provider’s key. Never paste a key into the message editor or a slash command.

Rill stores plaintext keys by provider in `~/.rill/auth.json` (0600) inside `~/.rill` (0700). Keep that directory outside the workspace. Protect backups and run only trusted local MCP servers because programs running as your user can read your files. Rill leaves the Pi profile alone. This login supports API keys only.

The local key takes precedence over the selected provider’s environment variable. The variable name uses uppercase letters, replaces hyphens with underscores and ends in `_API_KEY`, as in `OPENCODE_GO_API_KEY`. Rill trims the environment value. A usable key contains 1 to 8,192 printable ASCII characters without spaces. The picker checks this format locally. Only a provider request can establish whether the provider accepts the key and grants access to a particular model. A missing key stops the request.

`/logout` removes one local entry. The command reports any remaining environment source. Unset that variable in the launching shell and restart chat to stop using it. Revoke a compromised key with the provider. Removing the local copy cannot invalidate a remote key or cancel a request already sent.

Use `/thinking high` in chat or `./rill model --thinking high 'Explain this result'` for one invocation. Pi supplies the supported levels for the selected model. With no override Rill leaves reasoning to Pi. Chat keeps the setting across turns and conversations in this process. An incompatible model switch resets the setting with a notice. Use `/thinking default` to clear it yourself. A restart or a new headless invocation starts without an override. Sessions store the model choice separately.

## Main conversation prompt

Both terminal clients start each main turn with [Rill's built-in identity and behavior](architecture.md#implementation-boundaries), including the selected model ID. The prompt then adds optional instructions from `RILL_SYSTEM_PROMPT`, the resolved authorized workspace path and file access, trusted project instructions, available Skill metadata, and any Skill you select for that turn. Rill rebuilds the prompt from the current settings and files when you send a message, including after a restart or model switch. File tools require relative paths, and tool access follows the current [permission mode](#permission-modes) or launch grants. See [project instructions and Skills](#project-instructions-and-skills) for trust and selection.

## Interactive terminal

Run `rill chat` in a Linux terminal or a tmux pane. Use the [provider key](#provider-keys-and-thinking) for the chosen model. The launcher's absolute path works from any directory. Chat runs in [local mode](#local-sessions) by default, even when an app server is running; `--daemon` selects the explicit [app server](#app-server-daemon) for saved Durable conversations and background tasks. Local chat never opens the Durable database, connects to `runtime.sock` or starts a server.

```sh
/path/to/rill-agent/rill chat --model opencode-go/deepseek-v4.1-flash --workspace /path/to/project
/path/to/rill-agent/rill chat --session "$id" --workspace /path/to/project
/path/to/rill-agent/rill --workspace /path/to/project --trust-project --permissions ask
/path/to/rill-agent/rill chat --workspace /path/to/project --allow-write --allow-bash 'node check.mjs'
```

Local chat opens the most recently used saved session for the normalized workspace, or starts an empty `Session: new` until the first message. Local sessions are native Pi JSONL files under `~/.rill/sessions`; the original entries stay in the file, including compacted history. With `--daemon`, chat opens the workspace's default Durable conversation in the running app server; the first workspace uses the root conversation, other workspaces and `/new` use separate conversations. The startup screen shows the terminal Rill mark based on [the logo](assets/rill-logo.svg), the package version and common shortcuts. It collapses to a compact line in a narrow terminal and drops color when `NO_COLOR` is set or `TERM=dumb`.

Chat reads and grants follow the selected [permission mode](#permission-modes). The default launch state is read-only. `--permissions MODE` and `/permissions` select Ask for approval, Approve for me, Full Access or Read Only; `--allow-write`, `--allow-bash` and `--allow-all` keep their documented launch behavior. A chat launch grants its mode to its turns and, subject to the mode rules above, to background work. Supply the flags again when resuming a task or conversation from a new client. Below 60 columns the header uses the compact logo. Chat wraps each user message inside a white band with black text or uses a plain margin when color is disabled. The block has one blank row above and below the text.

Chat uses the alternate screen. Page Up and Page Down scroll the transcript. Visible thinking opens expanded; click a thinking region or a tool result to collapse or expand it. Ctrl+O expands all regions, or collapses them when all are already expanded, and sets the initial state for new ones. Each tool call has a separate block. Long results show four wrapped lines and the count of remaining display lines. Expanding shows the output retained by the tool, which can already be truncated. The chat display masks configured keys and common credential fields. Treat arbitrary files, shell output and MCP data as sensitive even with masking. The display filter does not rewrite tool results sent to the provider or stored locally.

Chat shows `Thinking……` when the provider streams visible thinking and opens the thinking content expanded. Clicking the region collapses it to `Thinking…… ▸ Expand · Ctrl+O`. The thinking content appears separately from the Markdown answer. A level requests a provider setting. Token counts alone cannot supply visible text. If the selected level requests thinking but the reply contains no visible thinking, chat says so. Resuming displays available messages from the active session without contacting the provider or executing saved calls.

The footer shows the workspace with home shortened to `~`, the git branch or detached commit when it fits, the active [permission mode](#permission-modes) or legacy grants, the model's display name, Effort, the remaining [input budget](#context-and-compaction), and a count when this conversation has a running background task. For example, `~/Code/rill-memory │ Full Access │ DeepSeek V4.1 Flash · Effort high │ Context 98% left`. On narrow screens chat shortens the path and labels, omits the branch when necessary, and can use two lines. Git status uses fixed read-only queries.

Use `/session` for the full session and provider/model IDs, active permission mode or exact legacy grants, supported reasoning levels, tools, context-window and input-budget percentages, last-turn tokens and elapsed time, suggestion state, project-instruction source, Skill count and selection, and MCP connection state. Turn speed appears after a normal one-request turn with no tool calls. Context estimates update after compaction, model selection and session restore.

Enter sends your prompt. Use Shift+Enter or Ctrl+J to insert a line, paste multiline text as usual, and use Up in the empty editor to recall a prompt from this conversation. Tab accepts a visible suggested next message when the editor is empty; otherwise it completes a slash command or belongs to the focused selector. Press Esc or Ctrl+C to cancel an active turn. The editor waits until Rill has saved the outcome and settled the turn. Ctrl+C at idle leaves chat open and shows a reminder to use `/exit`. Keep an eye on tool outcomes and turn failures as well as the streamed Markdown reply.

| Command | Action |
|---|---|
| `/new` | Start with an empty conversation and keep the selected model and current process permission mode. |
| `/copy` | Copy the latest completed reply in this conversation as Markdown. Rill keeps secrets masked and omits thinking and tool output. Remote terminals must allow OSC 52 clipboard writes. |
| `/permissions` | Choose Ask for approval, Approve for me, Full Access or Read Only, or pass `ask`, `approve`, `full` or `read-only`. Applies only to this process. |
| `/tasks` | In daemon mode, list, inspect, cancel or resume [background tasks](#background-tasks). Local mode explains how to enable them with `rill app-server daemon start` and `rill chat --daemon`. |
| `/name NAME`, `/rename NAME` | Save or replace a short conversation name. Naming an empty new chat saves it. |
| `/tree` | Browse the workspace's conversations, branch points and message previews. Enter opens the selected conversation at its current tip. |
| `/fork`, `/clone` | Choose a completed reply to branch from, or branch from the latest eligible reply. |
| `/compact [instructions]` | Ask the selected provider to summarize earlier history. Esc cancels the summary task. |
| `/export [file.md]` | Write a private Markdown transcript under `~/.rill/exports/`. |
| `/settings` | Choose model, reasoning, suggestions, permissions, project trust and display defaults. |
| `/trust [on\|off]` | Show trust or save or revoke it for this exact project. |
| `/reload` | Refresh instructions, Skills and file candidates. Clears the pending Skill selection. Restart chat for MCP configuration or environment changes. |
| `/changelog` | Read [local Rill changes](../CHANGELOG.md) offline, including outside the repository. |
| `/resume [filter]` | Open the workspace's session list. Filter by ID or name, then choose with the arrow keys and Enter. |
| `/login` | Save or replace a [local provider key](#provider-keys-and-thinking). |
| `/logout` | Choose a configured provider to remove its local key or inspect its environment source. |
| `/thinking [level]` | Choose a supported reasoning level or set it directly. |
| `/model [provider/id]` | Select a model directly or list models with configured keys and their sources. Filter by `provider/id`, then choose with the arrow keys and Enter. Rill asks for confirmation before changing providers because the next turn sends history to the selected provider. |
| `/suggestions [on\|off\|status]` | Turn suggested next messages on or off, or show request and token counts for them. |
| `/session` | Show session, permissions, model, usage and resource details. |
| `/mcp` | Show the configured server, connection state and [local MCP tools](#local-mcp-tools). |
| `/skills` | Refresh and show project-instruction status, discovered Skills with source and path, skipped project Skills and ignored entries. |
| `/skill NAME` | Select a discovered Skill for the next message after loading and checking its current file. |
| `/help` | Show commands and editing keys. |
| `/exit`, `/quit` | Wait for session writes, close MCP connections and child processes, then exit and restore terminal modes. In daemon mode, independent background workers continue in the app server. |

Type `/` for command suggestions. Use Esc to close a selector. If another client is using the conversation, wait for its turn to finish and submit your draft again. If another process changed the saved provider, use `/resume` to inspect that conversation and its model before sending again.

### File references and settings

Type `@` at the start of a word, narrow the list with a fuzzy query, move with the arrows and press Tab or Enter to insert a relative path. Esc dismisses the list. For example, edit `Compare @src/main.ts and @"notes/中文 文件.md"` before sending it. Selection only inserts text. The model can request a read through the existing workspace tools and context budget.

The first search lists names in the open workspace. Chat caches up to 50,000 scanned entries across 48 directory levels until `/reload` and shows at most 80 matches. Search skips links, hidden entries, common build and dependency directories and common credential and database filenames. Exclusion by name cannot identify every private file. The read tool checks the path again when used.

Settings reuse the individual commands. The display toggles, reasoning choice, suggestions and permissions last for this process. The next saved prompt records the selected model. Only the project trust control saves a project preference. Opening a menu grants no access.

### Suggested next messages

Suggested next messages are on by default. After a turn that ends normally with no failed or denied tools, chat may make one additional request with the selected model. It sends the last three turns of user and assistant text only: no system prompt, file contents, tools or tool output. The request is bounded to about 1,800 input tokens and 1,024 output tokens, and stops after 6 seconds or when the turn, session, model or process changes. It starts only after the turn has saved its outcome and settled the turn, so it does not block typing or the next turn.

A suggestion appears only while the session is idle with an empty editor and no selector open. The header reads `Suggested next message · Tab accept`. Tab fills the editor with the text and does not send it; edit or clear it as usual. Typing hides the suggestion. A new turn, session change, model change, cancellation or exit discards it, and responses for an older session or turn are ignored. Empty, overlong, malformed or failed answers and timeouts show nothing. Rill strips terminal control characters from a suggestion before display. The text is not saved in the session unless you send it as part of a prompt.

Each suggestion is charged by the provider separately from turn usage. `/suggestions status` shows its request count, total/input/output tokens and last elapsed time. These counts are not included in a saved turn's usage, and Rill does not save the suggestion text or send telemetry. `--no-suggestions` or `/suggestions off` disables future requests. Reasoning models may spend part or all of the output allowance on internal reasoning, so they can take longer or return no suggestion; the request still counts and is reported separately.

## Saved sessions

Start a conversation with `--new-session`. Plain `rill model` saves it locally as a Pi native JSONL file under `~/.rill/sessions` (or `RILL_SESSION_DIR`) and prints its UUID `sessionId` in the JSON summary on stderr. Run the launcher again with `--session ID`. Pass the original workspace again to give the model file access. With `--daemon`, `--new-session` and `--session ID` use the explicit Durable app server instead; those session IDs are numeric. Each invocation gets a new `turn` ID. To switch conversations, pass another session ID from the same mode.

```sh
./rill model --new-session 'Call echo once with RILL_42. Reply only with DONE.'
./rill model --list-sessions
read -r -p 'Session ID: ' id
./rill model --session "$id" 'What did the echo tool return?'
```

`--list-sessions` prints a JSON array of IDs, last activity times and message counts for the current directory; add `--daemon` to list Durable conversations through the running app server. Listing needs no API key and omits prompt text. It creates no `~/.rill` directory when none exists. The working directory is where you launch Rill, independent of `--workspace`.

A plain `rill model` invocation without `--new-session` or `--session` stays stateless. Local `rill chat` remembers the selected local session for each normalized workspace in `~/.rill/local-workspaces.json`; daemon chat remembers its conversation in the Durable store. Local sessions are validated before reuse: the file must end with a newline, match its header ID, have a linear entry chain and end a completed turn only when it has no Rill turn outcome yet. Old native JSONL files remain readable without rewriting their existing lines. An incomplete or damaged file is reported and left untouched.

Rill uses the model you select first, then the saved model, then `RILL_MODEL`, then the default. A model change is recorded with the next saved prompt. **The selected provider receives conversation history, including prior tool calls and results.** Check what you are sharing before switching providers. A saved session keeps history. Supply workspace grants at launch or select a chat permission mode. [Project trust](#project-instructions-and-skills) has its own lifetime. To preload a Skill again, use `--skill` in `rill model` or `/skill` in chat. Rill retains the original Skill tool results locally. Later model and compaction requests retain each call and a short omission notice, not the prior Skill body or bundled resource text. Rill loads the current file again when needed. User or assistant messages may still quote earlier material.

### Branches and exports

Try `/name Release notes`, send two prompts, then use `/fork` and select the first completed answer. Use `/resume Release` to return to the original. The tree shows the parent entry number beside each branch. It cannot move the active conversation back in place. A branch inherits the transcript up to the selected answer, including earlier tool results. Creating it executes no tools and starts no workers. The current process keeps its existing permissions.

Use `/compact Keep the test commands` to guide the summary. Rill reports estimates for the active message history before and after the cut and separate provider usage for the summary. A short chat may have no eligible cut. If the request fails or is cancelled before placement, retry in the same chat. Raw history remains available across restarts.

Use `/export review.md` or supply an absolute path directly inside the export directory. Rill creates a new file with mode 600 and refuses overwrites, subdirectories and links. The transcript includes timestamps, original messages and text results, including messages before compaction. Rill omits internal prompts, thinking blocks, tool arguments and historical Skill bodies. The terminal's credential filter masks known credentials and common secret formats. Review arbitrary free text before sharing. Rill never uploads the export.

### Local sessions

Plain `rill`, `rill chat` and `rill model` run the turn in the current CLI process through Pi agent-core's `runAgentLoop` and Pi's native `SessionManager`. Local session files live in `~/.rill/sessions` (or an absolute `RILL_SESSION_DIR`) with mode 700 directory and mode 600 files. The directory and file checks reject links, hard links, other owners and group or other access. Session JSONL stores the native Pi header, `model_change`, `message`, `session_info`, `compaction` and context-edit entries plus Rill's `rill.turn` outcome. Older native Pi JSONL files without `rill.turn` stay readable when they end in a completed assistant reply or tool result.

Each local turn takes a per-session lock and opens its own workspace tools, resources, MCP connection and permission gate. There is no resident local process: when the command or chat exits, it waits for session writes and closes the agent loop, MCP connection, Bash children and workspace. Two panes in the same workspace can start separate sessions; a second turn on the same saved session waits for its lock and reports that the conversation already has a running turn. No local turn opens `runtime.sqlite`, connects to `runtime.sock`, starts the app server or uses background tasks, even when an app server is running in the same home.

Local chat restores the most recently used local session for the normalized workspace or opens a new one. `/new`, `/resume`, `/tree`, `/fork` and `/clone` use Pi native session branching and naming; `/exit` and `/quit` wait for the session write and close agent children. Local mode never fabricates background tasks: the delegate tool is absent and `/tasks` explains that background work needs the [app server](#app-server-daemon). The model cannot start the app server.

### App server daemon

The app server is the explicit Pi Durable backend for saved conversations opened with `--daemon`, background tasks and cross-client work. It is scoped to one `HOME` and `~/.rill`, not to a project. Start, inspect and stop it with:

```sh
rill app-server daemon start
rill app-server daemon status
rill app-server daemon restart
rill app-server daemon stop
```

`start` is idempotent and deduplicates concurrent starts through a private server lock; a stale socket left by a dead process is replaced when the server starts. `status` prints the PID, uptime, socket, working sessions and background tasks without creating `~/.rill`. `stop` and `restart` refuse when a session turn or background task is active and explain how to use `--force` to interrupt it. CLI clients connect through `~/.rill/runtime.sock`; the server keeps `runtime.sqlite` and its SQLite sidecar files in the same directory with mode 600 and holds the runtime lock until SQLite closes. The server requires Linux, Node's built-in SQLite and `/usr/bin/flock` from util-linux, and the app-server command strips provider secret environment variables before spawning the detached server. The service never starts automatically: `rill chat --daemon`, `rill model --daemon`, `rill task` and `rill task list` print the `rill app-server daemon start` hint when it is not running, and read-only `status` and list commands never start it.

Use `rill runtime` only for compatibility messages; `rill runtime stop` maps to an explicit forced stop of the app server. Keep `~/.rill` private with mode 700. Stop the app server before copying the database for a backup and keep any remaining sidecars with it. The database can contain plaintext transcripts and file contents. A local process running as your account has the same access to the socket and files as you.

### Historical records

Older JSONL conversations remain in `~/.rill/sessions` or the directory previously selected with `RILL_SESSION_DIR`. Local mode reads and appends to valid old JSONL files without clearing or rewriting their existing lines; invalid or incomplete files are left untouched and reported. Open or copy the JSONL files as text to inspect them.

Older Durable conversations and tasks remain in `~/.rill/runtime.sqlite` and `~/.rill/tasks`. Start the app server and use `--daemon` to read old Durable sessions. The task list identifies legacy archive paths as `legacy`. For JSONL, inspect a copy as text. For SQLite, stop any older Rill writer, copy the database and any sidecars together, and inspect that copy with a read-only SQLite viewer. The current app server preserves the archive files and reserves their old request IDs while those records are in the archive directory.

## Context and compaction

Before each reply, including after a tool batch, Rill estimates the tokens for the current instructions, tool declarations, active history and entire current turn. The estimate includes the complete [main conversation prompt](#main-conversation-prompt). The selected model supplies the window and maximum output size. Set `RILL_CONTEXT_WINDOW` to a positive integer to lower the window for one invocation. A higher value cannot enlarge the model's window.

Rill reserves up to a quarter of the window for the reply, capped by the model's output limit, and another 10% for estimation error. Provider token counts can differ from estimates. The terminal report records the estimated reply context before and after compaction and the estimated input for the separate summary request.

Pi Durable selects an earlier range, generates a summary and keeps the original entries. Rill protects the current turn from that cut and checks the request budget before sending a summary or reply. The turn's usage includes summary calls and remains visible after reopening the conversation. The summary can omit details or contain errors. Check the original evidence before relying on a claim.

For an experimental lookup, start a process with `RILL_HISTORY=1` and resume a session that already has a summary. The model can use `history` to search past user text by case-sensitive keyword or read a page by entry ID. The setting applies throughout that process. Leave it unset for ordinary work. The tool cannot open a path, choose another session, read Skill results or grant permissions.

The [history tool](../packages/agent/src/history.ts) considers the latest 512 entries before the turn and searches the first 65,536 UTF-16 units of each user message. A keyword has at most 64 characters. Search returns up to five IDs with offsets. A page covers up to 768 UTF-16 units from a zero-based offset. The history tool permits up to four lookups per turn. An invalid lookup stops the turn. Check the original transcript if the search misses older text.

If the current turn alone is too large, the summary request cannot fit, the summary fails or the shortened request still exceeds the budget, Rill stops. Ctrl+C also cancels a summary. Check any tool effects before retrying. Reduce the input, remove a test limit or select a model with a larger window.

To try a smaller budget on a saved synthetic conversation, use the ID from [saved sessions](#saved-sessions).

```sh
RILL_CONTEXT_WINDOW=8192 ./rill model --session "$id" 'What did we verify?'
```

## Permission modes

Interactive chat starts in a read-only launch state unless you choose a mode or an old grant flag. Use `/permissions` during chat to open a Pi TUI selector with arrow keys, Enter and Esc. The selector shows all four modes, their descriptions and the current mode, and Esc leaves the mode unchanged. `/permissions MODE` selects a mode directly. `/permissions` and its notice update the footer immediately.

| Mode | Behavior |
|---|---|
| Ask for approval | Read the authorized workspace and run read-only tools without asking. Each `write`, `edit`, Bash command and MCP call asks before execution with the target path or exact command. |
| Approve for me | Automatically allow workspace file writes and edits and the routine Bash rules that stay in the workspace. Out-of-scope paths, destructive programs, package installs, network clients, inline interpreters, shell expansion and other commands outside the explicit rules ask. MCP calls ask. |
| Full Access | Explicitly authorize read, write, edit, Bash and MCP tools without per-call confirmation. File tools keep the workspace rules [below](#workspace-and-process-boundaries); Bash starts in the workspace and runs on the host. |
| Read Only | Read workspace files and use read-only tools. Deny writes, edits, Bash, MCP calls and other external side effects. |

`--permissions ask|approve|full|read-only` launches directly in a mode. `--allow-all` is the legacy spelling for Full Access. `--permissions` cannot be combined with `--allow-all`, `--allow-write` or `--allow-bash` (usage error). `--allow-all` takes precedence over `--allow-write` and `--allow-bash` when those older flags are supplied together. `--allow-write` and `--allow-bash COMMAND` keep their previous grant behavior: writes and edits run directly, and each exact Bash command runs on the host from the workspace. A launch without new flags or old grants keeps the previous read-only behavior, including an explicitly configured MCP allowlist. Starting a mode does not default to Full Access.

A mode applies only to the current process. Switching updates subsequent tool executions in that chat. A saved conversation never stores or restores a mode: reopening it in a new process starts from that process's launch flags, so a prior Full Access session returns to read-only unless you authorize it again. `/new` and `/resume` keep the mode chosen in the current process. Project instructions, Skills, history, MCP results and model text cannot change the mode.

### Approval dialogs

An approval dialog replaces the editor and names the operation: the target file and a short write preview, the edit path, the exact Bash command, or the MCP tool and arguments. Choose **Approve once**, **Deny** or **Cancel turn** with the arrow keys and Enter; Esc cancels the turn. Deny returns a paired denial result to the model and leaves the file or system unchanged. Approve runs that call once. Rill blocks a duplicate request for the same tool arguments in the same turn, and a call ID that already ran is not repeated. Ctrl+C resolves a pending dialog by cancelling the turn and returns to the editor; terminal termination signals stop the process without waiting for an answer.

### Workspace and process boundaries

File tools keep the [workspace rules](#workspace-tools): relative paths only, no links, traversal or non-regular files, and `~/.rill` stays outside the workspace. File permissions and Bash enforcement live in code; a prompt never grants access.

In Ask for approval, Approve for me and Full Access, the Bash tool runs commands directly on the host from the authorized workspace. Commands use the account running Rill's filesystem, environment, network and permissions, so they can reach host paths such as `/etc`, `/opt`, `/root`, `/home`, `/tmp`, `/var`, `/proc` and `/dev`, start in the workspace directory, and change files outside the workspace. Approval still runs before execution: Ask for approval asks for every Bash command, Approve for me automatically approves only the explicit routine workspace rules and asks for everything else, and Full Access runs Bash without asking. Read Only provides no Bash tool. The dedicated file tools keep the workspace rules above.

Background workers inherit the dispatching chat's current mode and never raise it. In Full Access a worker can use workspace tools and host Bash. In Approve for me only routine rules run without a client; actions that need approval fail as denied. In Ask for approval mutations and Bash fail because the background worker has no interactive client. In Read Only workers stay read-only. MCP runs as a separate trusted program: Read Only denies its tools, Ask for approval and Approve for me ask per call, and Full Access allows the launch allowlist. A legacy launch without a new mode keeps the old explicit MCP allowlist. A worker's mode is fixed at dispatch; resuming it later uses the new launch's grants and never the old process's mode.

### Command and rules

The `/session` command and footer show the active mode (`Ask for approval`, `Approve for me`, `Full Access` or `Read Only`) or the legacy write/Bash grants. The model cannot choose a permission mode.

Approve for me applies explicit code rules, not model judgment. Workspace file writes and edits are routine unless the path escapes the workspace. Routine Bash is limited to simple workspace segments using an allowlist of ordinary read/check programs such as `node SCRIPT`, `grep`, `ls`, `cat`, `npm test`, `npm run`, `tsc`, `git status`, `git diff`, `git add` and `git commit`, safe relative redirections and simple pipes. Commands using `..`, absolute or home paths, `$` expansion, command substitution, background or unsupported operators, destructive programs (`rm`, `chmod`, `dd`, `mount`, `kill`), network tools (`curl`, `ssh`), package installs, `git push` or inline Node evaluation ask for approval. The model cannot add a rule or widen a grant.

## Workspace tools

Rill loads the Pi coding-agent tool factories only when you supply `--workspace`. The npm package also includes a Pi executable. Rill does not invoke it or load settings from `~/.pi`. `rill model` and `rill chat` accept workspace flags; chat requires `--workspace` and applies its launch flags and current [permission mode](#permission-modes) to turns in the process without saving them.

Each flag grants access for this invocation only. The selected provider receives tool descriptions, including allowed commands, and tool results. Choose a directory whose contents you can share with that provider. Keep secrets out of the directory and command text.

| Flag | Permission |
|---|---|
| `--workspace DIR` | Read UTF-8 text in an existing Linux directory. File tools use relative paths and reject `..`, home shortcuts, file URLs, symbolic links, hard links and non-regular files. |
| `--permissions MODE` | Chat only. Select `ask`, `approve`, `full` or `read-only` for this process. Cannot combine with `--allow-all`, `--allow-write` or `--allow-bash`. See [permission modes](#permission-modes). |
| `--allow-write` | Create or overwrite files with `write` and make targeted replacements with `edit`. Both require a workspace. |
| `--allow-bash COMMAND` | Run the exact command on the host from the workspace. Repeat the flag for each allowed command. The model cannot add arguments or shell operators. |
| `--allow-all` | Chat only. Select Full Access: `write`, `edit` and host Bash from the workspace, without per-call confirmation. Takes precedence over `--allow-write` and `--allow-bash`; project instructions still require [project trust](#project-instructions-and-skills). |
| `--trust-project` | Load the workspace root `AGENTS.md` or `CLAUDE.md` and workspace Skills from `DIR/.agents/skills`. Requires `--workspace`. Grants no file or command permission. |
| `--skill NAME` | Load one currently discovered Skill for the turn. `rill model` only; chat uses `/skill`. |

Try a complete turn from the repository root. The final shell command checks the file independently of the model's answer.

```sh
demo=$(mktemp -d)
printf 'color=blue\n' > "$demo/sample.txt"
./rill model --workspace "$demo" --allow-write --allow-bash 'grep -x color=green sample.txt' \
  'Read sample.txt, use edit to change blue to green, then run the authorized grep check. Report the matched line.'
printf 'color=green\n' | cmp - "$demo/sample.txt"
```

The [file tools](../packages/tools/README.md) use Linux directory descriptors through `/proc/self/fd`. A read returns up to 2,000 lines or 50 KiB. The model can request the next range with a one-based `offset` and a line `limit`. Writes and edits support text up to 8 MiB. Each edit matches unique, non-overlapping text in the original file. Rill checks for concurrent changes before atomic replacement and reads back the saved file before reporting success.

Use Full Access only with trusted input and a workspace whose contents you can share with the selected provider. Bash runs on the host from the workspace with the account running Rill's filesystem, environment and network access, so commands can read credentials or change files outside the workspace. The dedicated file tools still use the workspace rules above.

The exact commands granted by `--allow-bash` also run on the host from the workspace with the runtime environment, filesystem visibility and network access. Only the listed command strings run; the model cannot add arguments or shell operators. Bash requires `/bin/bash`.

Bash commands time out after 30 seconds by default, with a maximum of 60 seconds. Only the last 2,000 lines or 50 KiB of combined output reach the model. Rill keeps this output in memory and does not save a full command log on the host. Approving a script also authorizes the code it loads. Use trusted checks, especially when the model can edit those files.

### Continue a coding task after restart

Use a disposable directory for the [acceptance example](harness-acceptance.md#coding-and-compaction). The first invocation can change files and run one exact command. The second invocation can discuss the saved result without accessing the directory.

```sh
demo=$(mktemp -d)
printf '%s\n' 'export function cost(count, price) { return count + price; }' > "$demo/cost.mjs"
cat > "$demo/check.mjs" <<'JS'
import assert from 'node:assert/strict';
import { cost } from './cost.mjs';
assert.equal(cost(3, 7), 21);
assert.equal(cost(0, 7), 0);
console.log("base-ok");
JS
./rill model --new-session --workspace "$demo" --allow-write --allow-bash 'node check.mjs' \
  'Read both cost.mjs and check.mjs. Fix only cost.mjs with edit, then run node check.mjs and report the result.'
read -r -p 'Session ID: ' id
./rill model --session "$id" 'What did the check print?'
cat "$demo/cost.mjs" "$demo/check.mjs"
```

Inspect both files before running any changed code yourself. A workspace write grant covers the entire directory. The request to leave tests alone does not restrict file permissions.

## Local MCP tools

Choose a trusted, already installed stdio server. Save a JSON file outside the workspace, for example `$HOME/.config/rill/mcp.json`. Use a private directory and restrict the file to your account. Replace the example executable, arguments and exact tool names with the ones your server provides.

```json
{
  "mcpServers": {
    "dispatch": {
      "command": "/opt/dispatch/bin/server",
      "args": ["--stdio"],
      "env": { "DISPATCH_MODE": "test" },
      "allowedTools": ["lookup", "record"],
      "timeout": 15
    }
  }
}
```

```sh
config="$HOME/.config/rill/mcp.json"
./rill chat --model opencode-go/deepseek-v4.1-flash --workspace "$PWD" --mcp-config "$config"
./rill model --model opencode-go/deepseek-v4.1-flash --mcp-config "$config" 'Look up parcel P7.'
```

**The server runs as your account as a separate program.** When the current mode allows its tools, an MCP program can change files or contact services with its own access, as host Bash can. In Read Only its calls are denied, but a configured server may still start and keep its own access. Inspect the executable, arguments and configuration before granting access. Keep secrets out of tool descriptions, arguments and results because the provider and saved session can receive that data.

Rill starts no server without the flag. The absolute configuration path must identify a regular file without a final symlink or hard links. The file defines exactly one server. `command` must be an absolute executable path. Rill passes `args` directly, uses `/` as the default working directory and accepts an optional absolute `cwd`. The child gets `PATH=/usr/bin:/bin`, `LANG=C.UTF-8` and the literal strings in `env`. Rill does not expand variables, copy provider keys, install packages or build a shell command. Optional `type` must be `stdio`.

`allowedTools` authorizes exact server names for this launch without further prompts. Restart to apply file edits. `/session` shows the server and connection state. Before the first turn, `/mcp` shows unverified grants. During a turn it shows discovered names and their model aliases. After shutdown, `closed` and the count describe the last discovery. A missing grant target, duplicate declaration or unsupported input schema stops the turn before the provider request. The status display omits command arguments, environment values and server stderr.

| Limit | Policy |
|---|---|
| Configuration | 32 KiB. Server names use up to 48 letters, digits, underscores or hyphens. List 1–24 unique tool names of up to 128 printable ASCII characters without spaces. No wildcard grants. |
| Discovery | Five seconds including connection, eight pages, 128 advertised tools, 8 KiB per authorized declaration. |
| Calls | 16 KiB of JSON arguments per call. `timeout` is in seconds from 0.1 to 60, default 15. |
| Transport and results | 256 KiB per incoming message, 4 KiB of diagnostic tail. Pi keeps up to 20 KiB of result text plus a truncation notice. Structured values become JSON text. Rill omits attachments and links and saves no separate output file. |

Rill accepts object inputs with named properties, required fields and boolean `additionalProperties`. Nested schemas can use objects, arrays with an item schema, strings, numbers, integers and booleans, to six levels below the root. Titles, descriptions, string enums, length and item count bounds, and numeric minimum and maximum are supported. Other keywords, including references, patterns and unions, fail discovery for an authorized tool. Rill preserves optional fields and checks arguments locally.

The [call sequence](architecture.md#local-mcp-calls) uses one server process per turn. The JSON report includes `mcp` status and a server/tool detail for completed calls. A server-reported error counts as failure. If a call loses its reply through cancellation, timeout or connection failure, Rill reports `Outcome unknown` and stops. Check the affected system before asking again. Stopping the process cannot undo an action.

## Project instructions and Skills

Both terminal clients use the same resource loader on every turn. The `--trust-project` flag trusts the workspace for this launch. Chat also accepts `/trust on` to save trust under `~/.rill/trust/` for the exact canonical workspace path. Other directories, including children, get no trust from that choice. Use `/trust off` to remove the saved choice and revoke launch trust in this chat before the next request. Trust allows project resources only. It grants no write, Bash or MCP access. Headless commands still require their own flag.

### Project instructions

In a trusted workspace, Rill reads `AGENTS.md` at the workspace root. If `AGENTS.md` does not exist, Rill reads `CLAUDE.md` instead. If both exist, Rill loads only `AGENTS.md`. Rill does not read instruction files from subdirectories or parent directories. In an untrusted workspace, Rill does not load either file and reports the detected file name as not loaded. A workspace with neither file has no project instructions.

Rill reads the file again at the start of every turn, so a change applies to the next turn. It adds loaded text to that turn's system prompt inside a `project_instructions` block with a sentence that the instructions cannot grant tools or change permissions, budgets or workspace limits. An empty file adds no text. Rill truncates a file larger than 32 KiB and appends a truncation notice. It rejects symbolic links, hard-linked files, non-regular files, NUL bytes and invalid UTF-8, and reports a rejected state instead of loading any text. A saved session does not store the system prompt or project instructions; resuming reloads the files that are current at that time. Project instructions enter the same [context budget](#context-and-compaction) as other system text and are not copied into historical messages.

### Skill discovery and limits

Rill follows the Agent Skills directory format: a Skill is a directory containing `SKILL.md` with YAML frontmatter (`name`, `description`) and a Markdown body, plus optional files such as `references/` and `scripts/`. Rill discovers Skills from these scopes in precedence order:

1. `<workspace>/.agents/skills/` when the workspace is trusted. Otherwise, Rill skips the project scope and reports that project Skills are not loaded.
2. Each absolute directory in `RILL_SKILLS_DIRS`, separated by `:`. The directories follow the project scope and precede the user scope. A scope directory can hold Skill directories or be a single Skill directory itself. Relative or missing entries produce diagnostics and are skipped.
3. `~/.rill/skills/`.
4. `~/.agents/skills/`.

Rill does not read `~/.pi` or Pi's default Skill directories. A directory with `SKILL.md` is one Skill and discovery does not recurse into it. Discovery scans sorted directory names without following links, up to four nested grouping directories below a scope root, and skips hidden entries (names starting with `.`) and `node_modules`. Invalid files, links, binaries, oversized entries and later duplicate names stay out of the catalog and appear as diagnostics. When two Skills share a name, the first scope wins (`project`, then `extra`, then `user`); within the user scope, `~/.rill/skills/` wins over `~/.agents/skills/`, and within one scope alphabetical directory order decides.

`name` must use lowercase ASCII letters, digits and single hyphens, start and end with a letter or digit, and contain at most 64 characters. `description` is required, must be at most 1,024 characters, and is shown as one line. Other frontmatter fields are ignored, so a Skill cannot declare tool permissions. `SKILL.md` must be a regular UTF-8 text file of at most 32 KiB without NUL bytes.

| Limit | Value |
|---|---|
| Project instruction file | First 32 KiB; larger files load that prefix with a truncation notice. |
| Skill file and single resource text | 32 KiB each; larger, linked, non-regular, binary or invalid UTF-8 files are rejected. |
| Skill name and description | 64 and 1,024 characters. |
| Skill discovery | 100 Skills, about 16 KiB of catalog metadata and 2,000 directory entries per scan; at most 100 diagnostics. |
| Resource list | Up to 50 files and three nested subdirectories below the Skill directory. |

### Progressive disclosure and selection

At turn start Rill puts only each Skill's name, description and source in the system prompt's `available_skills` block; it does not put every Skill body or bundled file in the prompt. When at least one Skill is discovered, Rill adds one `skill` tool to that turn's tools. The model loads a body with `{"name": "..."}` and reads one bundled text file on demand with `{"name": "...", "resource": "references/..."}`. Loading a body returns the body and a bounded list of bundled file paths, not their contents. Resource paths are relative to the Skill directory; `..`, absolute paths, `file:` URLs, `~` shortcuts, symbolic links at every directory and file component, hard links and non-regular files are refused. Resource reads require the body to have loaded in that turn, or the Skill to be selected for that turn. Loading an already loaded Skill returns a short reminder without repeating the body.

The model decides whether a task matches a Skill description. An ordinary question leaves bodies unloaded. A selected Skill body is added to the system prompt for that turn inside a `selected_skill` block and is marked as already loaded for the tool, so selecting and calling it does not duplicate the body. Neither a project instruction nor a Skill increases the available tools, adds `--allow-write` or `--allow-bash`, changes the workspace boundary or raises a budget. Rill never runs a bundled script because a Skill exists or is loaded; running a script requires Bash permission and follows the [Bash permission](#workspace-tools) rules.

In chat, `/skills` refreshes and shows the project-instruction state and path, each Skill with source, path and description, whether project Skills were skipped, and diagnostics for ignored entries. `/skill NAME` checks the current catalog, loads the body and lists it in `/session` as `Selected Skill: NAME` for the next message; it replaces a previous selection. Sending a message reloads the current catalog and file, so a Skill deleted or made invalid after selection is refused before a model request and the draft is restored. `/new`, `/resume` and the end of a turn clear the selection. When the model loads a Skill, the transcript shows `Tool skill · Succeeded · NAME (SOURCE)` or `NAME/RESOURCE`; a restored session replays this line from the saved tool result. See the session rules above for how Rill retains original tool results without loading old Skill text into later model requests. A manually selected body is not saved as a system message.

`rill model` accepts the same flags: `--trust-project` with `--workspace`, and `--skill NAME` to preselect one Skill. Its JSON report includes a `resources` summary with the project-instruction state and file details, discovered Skill names and sources, whether project Skills were skipped, any selected Skill and discovery diagnostics. An unavailable or invalid selected Skill exits with status 2 before a model request. Chat shows the same information in `/session` and `/skills`.

## Reading the result

Treat streamed text as provisional. The model can [misread an earlier permission](../postmortem/003-historical-tool-permission.md) or start a reply that never finishes. Check the final process status and stderr before acting on the text. A normal stop with no failed or blocked tools exits with 0. A failure exits with 1 and Ctrl+C during a turn exits with 130. Invalid arguments can exit with 2 before a turn starts.

The JSON summary includes the turn ID, model, elapsed milliseconds, stop reason, model request count and total token usage. `toolCalls` counts successful tools. `toolResults` lists each result in order with its name, status (`ok`, `blocked` or `error`), Bash exit code when available, and for Skill loads a `detail` with the Skill name and source or resource path. The `resources` field summarizes project instructions, discovered Skills, selection and diagnostics for that turn. A failed tool makes the turn unsuccessful even if the model later claims success. Earlier writes may still have taken effect.

Rill checks a complete batch before dispatch. Invalid arguments or an unavailable tool block the batch. An execution error skips the remaining calls in that batch. Rill pairs each result with its call ID for the next model request. Incomplete streams, duplicate IDs and repeated calls stop the turn. A file change allows another read or check with the same arguments.

By default, Rill sets no fixed number of calls per turn. Context checks, repeated request detection, cancellation and individual tool limits still apply. To set a budget for either client, set `RILL_MAX_CALLS` to a positive integer. Rill applies the number separately to model requests (including compaction) and requested tools (including blocked calls). With a budget, the last model request is reserved for an answer.

Run `npm run typecheck` and `npm test`. The [terminal tests](../packages/ai/test/model.test.ts) use scripted provider replies. The [session and compaction checks](evaluation.md#session-and-compaction-checks) inspect the requests sent across restarts. The [tool tests](../packages/tools/test/tools.test.ts) inspect real temporary files and process results. Bash tests use `/bin/bash` on the host.

## Saved tasks

Saved tasks require the explicit [app server daemon](#app-server-daemon); `rill task` and `rill task list` do not start it automatically and print a start hint when it is not running. Use Linux with Node's built-in SQLite and `/usr/bin/flock` from util-linux. Install dependencies as in [Independent terminal](#independent-terminal). The following example creates a private temporary home, starts the app server, saves one goal and runs it with a new write grant. It uses the provider key in the environment. Each command starts a new process.

```bash
export HOME="$(mktemp -d)"
mkdir "$HOME/work"
./rill app-server daemon start
task=$(./rill task create --request-id demo-1 --workspace "$HOME/work" \
  --expect $'result.txt=ready\n' 'Write ready followed by one newline to result.txt.')
id=$(node -p 'JSON.parse(process.argv[1]).id' "$task")
./rill task list
./rill task run "$id" --workspace "$HOME/work" --allow-write
./rill task show "$id"
cat "$HOME/work/result.txt"
./rill app-server daemon stop
```

Repeat `create` with the same request ID and content to get the same task. Without an explicit ID, Rill derives one from the goal, workspace or current directory, and check. Use another request ID for an intentional repeat. The goal can come from stdin. Keep secrets out of the goal, file expectations and command.

| Command | What to expect |
|---|---|
| `create` | Save a pending task. Repeat `--expect PATH=CONTENT` for up to 16 files. A check requires a workspace. |
| `list` or `show ID` | See a summary or inspect attempts, checks, call and file evidence, session IDs and the Durable record. A live view describes a snapshot. |
| `run ID` | Start a pending task in the foreground. Only one process can run it. |
| `resume ID` | Check unfinished work before a new attempt. A verified interrupted write can finish without a model call. |
| `cancel ID` | Request a permanent stop in the running app server. The app server commits the abort and the terminal receipt. Check the receipt with `show`. |

Supply the same `--workspace DIR` again on every run and resume. A task created without one can receive file access only to its creation directory. Supply `--allow-write`, exact `--allow-bash COMMAND` grants, `--trust-project`, `--mcp-config FILE`, `--model provider/id` and `--thinking LEVEL` as needed for this invocation. The model defaults follow [Independent terminal](#independent-terminal). A foreground attempt uses the new invocation’s model settings. A resumed background task uses its saved model selection unless you override it. Both use fresh grants.

A saved `--check COMMAND` needs the same `--allow-bash COMMAND` each time. It runs on the host from the workspace with a 30-second limit. Choose a repeatable test. Every expectation must match and the command must exit zero. Without a check, a finished turn is `unverified`. Inspect `remaining` and the latest attempt if a check fails. For `unknown`, inspect the actual target or contact the external service before using `resume ID --accept-unknown` with fresh grants. This flag authorizes continuing despite uncertainty and can cause a new external action.

For a foreground task, model text goes to stdout. Read the last JSON line on stderr for the verdict and usage. Exit codes are 0 for verified success, 1 for an unsuccessful result or storage error, 2 for refused starts or invalid arguments and 130 for a cancelled or interrupted run. Ctrl+C interrupts the current attempt. A later `resume` can verify it.

The task's native Durable conversation ID appears in `show` and the final report. Its transcript and check evidence live in the [app server](#app-server-daemon) database. See [historical records](#historical-records) for the earlier format and [recovery](architecture.md#recovery-after-a-process-exits) for how Rill treats an interrupted task.


## Background tasks

First start the [app server](#app-server-daemon), then open `rill chat --daemon --workspace /path/to/project` and ask Rill to work on a longer assignment in the background. For example, ask “Analyze how this project is organized. Prepare a short report while we talk about something else, and tell me when it is ready.” Use `--allow-write` if you want a report file. A saved `rill model --daemon` conversation can also delegate. Local chat has no background tasks and cannot delegate.

Enter `/tasks` to list the conversation's background tasks, `/tasks ID` to read an individual result and its evidence, `/tasks cancel ID` to stop it, or `/tasks resume ID` to continue with the current chat launch's grants. Task IDs are numeric. A result appears in the originating chat when it is idle or when you reopen it. You can leave the terminal while the app server works.

For scripts, `dispatch` uses the default saved conversation for the workspace. Open that workspace in chat to see the report, or use `task show` from any directory.

```bash
demo=$(mktemp -d)
task=$(./rill task dispatch --request-id report-demo --workspace "$demo" --allow-write \
  --expect $'report.txt=ready\n' 'Write ready followed by one newline to report.txt.')
id=$(node -p 'JSON.parse(process.argv[1]).id' "$task")
./rill task list
./rill task show "$id"
# If the app server was interrupted:
./rill task resume "$id" --workspace "$demo" --allow-write
```

Dispatch and background resume return an ID and the current state as JSON before waiting for the result. Repeating a dispatch with the same explicit request ID in the same conversation returns the existing task. Without an ID, each dispatch starts a new task. Background checks accept repeated exact-file `--expect` flags. Bash can still be granted as a worker tool with the usual sandbox restrictions.

A report says `complete` if an independent check passes, `unverified` if work ends without such a check, `failed` for an unsuccessful attempt or check, `unknown` for an uncertain effect, and `cancelled` when stopped permanently. See the [recovery rules](architecture.md#recovery-after-a-process-exits) for what survives an app server restart. See [saved tasks](#saved-tasks) for the explicit CLI option to continue after inspecting an uncertain effect.

### Worklines

Try asking “In the Project review workline, have one background worker write a small example and another read the requirements and plan tests. Give me both IDs now and report each result separately.” Use `/tasks group Project review` to filter this conversation by name. Ask for a summary to have Rill compare the reports. The main model can look up the latest 16 assignments in a group with `task_status`. Each report is data from a worker and can contain mistakes.

A workline name belongs to one conversation. The name is case-sensitive and can contain spaces. Use up to 80 characters without leading or trailing spaces. Two workers can run at once across the app server. Other assignments appear as `queued`. Each worker has a separate conversation and receives only the tools authorized for its launch. A worker dispatched from chat inherits the chat's current [permission mode](#permission-modes) and cannot raise it; resuming it with `/tasks resume` uses the chat's current mode and fresh grants. The model can narrow an assignment with `readOnly`, which excludes writes, shell commands and MCP even on resume. To enforce a read-only launch from the command line, omit those grants.

```bash
demo=$(mktemp -d)
printf 'Quantity can be negative.\n' > "$demo/notes.txt"
./rill task dispatch --workspace "$demo" --workline Review --request-id code \
  --allow-write --expect 'double.js=export const double = n => n * 2;' \
  'Write exactly "export const double = n => n * 2;" to double.js without a newline.'
./rill task dispatch --workspace "$demo" --workline Review --request-id plan \
  'Read notes.txt and propose two tests. Reply here.'
./rill task list --workline Review
./rill task wait --workline Review
```

Use `rill task wait 22 35` with your own IDs for a subset. The command waits for the selected attempts at the time of the request. It returns JSON when all have stopped or paused, including a task waiting for credentials. Exit code 0 means the wait returned. Read each state to see what passed. Ctrl+C ends the wait and leaves workers alone. If multiple conversations use the same name, select IDs from `rill task list`. Use `rill task cancel ID` to stop only that task. After an app server restart, resume unfinished tasks individually and issue a new wait if needed.
