# Execution machines, browsers and desktops

[Evidence ledger](README.md#roam-extensions) · [Paths to isolate](storage-and-profile.md)

## Select a machine once

```mermaid
sequenceDiagram
  participant W as Worker or web pane
  participant S as Plugin server
  participant E as Machine host
  participant B as Chromium
  participant D as Native driver
  W->>S: Session, conversation and action
  S->>S: Check principal, location and grants
  S->>E: Resolve current machine connection
  alt Local browser
    S->>B: Playwright persistent context
    B-->>S: Page state and frames
  else Remote browser
    S->>E: Start installed Chrome with debugging pipes
    E->>B: Launch under machine account
    S->>E: Playwright over local CDP bridge
    E-->>S: Remote CDP responses
  else Desktop
    S->>E: Verify and deploy matching driver
    E->>D: Start process and check permissions
    D-->>S: Action results or screen stream via machine
  end
  S-->>W: Authorized result, updated pane or failure
```

This is a logical sequence. The native process and browser can persist across calls. The server owns the browser controller even when the browser runs elsewhere.

| Path | Mechanism and prerequisites |
| --- | --- |
| This device | `plugins/environments/{this-device,local-mode}.ts` select Node for ordinary local operations. A daemon can provide listings and kept terminals. Windows needs the daemon for process control. `PI_ROAM_LOCAL_PI_ENV=1` requires the daemon for the full local path. `src/daemons.ts` resolves matching binaries. |
| SSH | `plugins/ssh/{config-hosts,connector,fingerprint,askpass}.ts` handle host choices, trust and credentials. `packages/env/src/ssh.ts` provides `deployDaemon` and `sshConnection`. The daemon and remote account need the right platform and filesystem permissions. |
| Enrolled agent | `plugins/radius/{agent-cli,connector}.ts`, `plugins/radius/account-machines.tsx` and [Pi Env agent instructions](https://github.com/earendil-works/pi/blob/main/packages/env/docs/agent.md) describe gateway enrollment by device flow or code, service installation and reconnect. The connector waits for the agent handshake. Radius introduces an external service decision. SSH can be evaluated separately for self-hosting. |
| Execution | `plugins/environments/{hosts,machines,worker}.ts` resolve a machine under workspace access. `packages/env/src/{connection,remote-env,process,http}.ts` carry file operations, processes and HTTP. The daemon selector names Linux, Android, macOS and Windows x64/arm64 targets. Binary availability, enrollment and desktop support are separate checks. |

**Windows server caveat.** The inspected `src/bin.ts` prints `WINDOWS_IN_PROGRESS`. It warns that SSH hosts are unavailable from that server, forced stops are abrupt and the file vault relies on profile permissions. A Windows target reached from Linux is a separate case. The [installer design](https://github.com/earendil-works/pi/blob/main/apps/roam/docs/install.md) also marks the Windows Radius enrollment command experimental.

An offline machine must be shown as unavailable. Keep its ID and folder on each assignment. After reconnect, inspect the target result before replaying a write. Do not send a failed remote command to the server's local shell.

## Browser

The [Browser repository](https://github.com/badlogic/pi-roam-browser) declares Playwright and `ws`. `worker.ts` advertises actions and `web.tsx` contributes a session pane. `server.ts` serves the Browser object. `access.ts` checks the caller's session, validates the main or subagent conversation and derives the current folder and machine from agent settings. A person needs session send access. The machine grants distinguish local read, use and agent work. Only the owner can request browser installation. Tabs are scoped to conversations inside a session profile. A shared session can expose signed-in sites.

- **Local.** `installer.ts` checks `chromium.executablePath()` and invokes the Playwright CLI to install Chromium if requested. The host still needs compatible system libraries and a functioning Chromium sandbox. The plugin sets `chromiumSandbox: true`. See [the Linux setup notes](https://github.com/badlogic/pi-roam-browser/blob/main/CONTRIBUTING.md#run-locally). `engine.ts` uses headless `launchPersistentContext`, a tab store and a machine index. `newCDPSession` supports low-level control. A retained browser profile can preserve cookies between launches. A site can expire a login, and session cleanup can remove its profile.
- **Remote.** `remote.ts` looks for an installed Chrome or Chromium, launches it via a shell on macOS/Linux or PowerShell on Windows, and bridges debugging pipes to a server-loopback WebSocket for `connectOverCDP`. The remote machine supplies its own network and localhost. `PI_ROAM_BROWSER_HEADED=1` selects a hidden-window path on Mac. This is a dedicated profile, with no guarantee of attaching to a person's open browser. The developer [documents limitations](https://github.com/badlogic/pi-roam-browser#readme) including no Gondolin browser support. No general site allowlist is evident. Review pane access even when agent tools are off.
- **User control.** `pane.tsx`, `screen.tsx`, `turns.ts` and `video.ts` handle display and shared input. Treat pages, clipboard and account state as sensitive. A missing executable, refused machine or failed CDP link is a failed action.
- **Important file boundary.** `access.ts` sets `files` only for a local machine with appropriate rights. `server.ts` checks it for upload and download. `browser-page.ts` resolves the project path, checks real paths and expects a regular upload file or new download target. Remote browsing does not imply these browser actions work remotely.

## File delivery independent of the browser

`plugins/files/contract.ts` defines `Files.read`, `download`, `page`, `upload` and `attach`. The latter operations issue URLs under the caller's access. `plugins/files/{server,download,upload}.ts` resolve the machine for transfers. `packages/env/src/paths.ts` supplies the upload root on that machine. Store the authorized machine, workspace and file reference with the report. Verify existence and readability there, then issue a fresh link for the recipient. An expired URL, inaccessible machine or unverified browser download is an incomplete delivery.

## Computer Use

[Computer Use](https://github.com/badlogic/pi-roam-computer-use) implements tools in `tools.ts` and `worker.ts`. `agent-rights.ts` follows live Work access and action switches even while drivers load. `computers.ts`, `drivers.ts` and `driver-file.ts` resolve a release asset named in `driver.json`, check SHA-256 and cache it. `systems.ts` installs and verifies the machine copy. `driver-process.ts` launches locally or via Pi Env `openProcess`. `screens.ts` contributes an HTTP WebSocket for screen sessions, `sign-in-lives.ts` tracks access and `screen-player.ts` decodes frames. The desktop stream carries no general file-transfer protocol.

| Target | Source-backed scope |
| --- | --- |
| macOS | `driver/` and the developer's [permissions and limits](https://github.com/badlogic/pi-roam-computer-use#readme) describe Accessibility for app operations and screen capture permission for viewing. The build targets macOS 14+, with testing reported on 26.4 Apple silicon. Background operations depend on app accessibility support. Recheck permissions when the launching program changes. |
| Windows | `driver-windows/` and `driver.json` supply a separate executable. The developer reports limited Windows 11 x64 VM testing. A locked desktop and protected prompts can stop viewing and control. A Windows ARM64 Roam shell does not establish a matching native driver. |
| Linux | No Linux entry in `driver.json` or `systems.ts`. A Linux server can host the controller and use a supported remote computer. Local Chromium and shell access do not give Linux desktop control. |

These are implementation findings and upstream reports. No drivers, remote logins, graphical sessions, downloads through browser tools or reconnection tests were run. Qualify local browser use first, then one isolated SSH target, then optional native control with explicit permission.
