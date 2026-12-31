# Bash ran in a minimal Bubblewrap root

Reported on 2026-12-31, baseline `e8f4e93`.

## What happened

In Rill CLI chat, the Bash tool ran `hostname -I` and saw the host machine, but could not see `/etc`, `/opt` or `/root`. The agent had to copy `/etc/passwd` and `/etc/resolv.conf` through a helper before it could reach a loopback sshd and open a real host shell. A normal coding-agent Bash tool runs on the host from the workspace; this one saw only `/usr` and a private temporary directory.

## Cause

[packages/tools/src/bash.ts](../packages/tools/src/bash.ts) implemented the `workspace` command grant used by Ask for approval, Approve for me and Full Access with Bubblewrap. The mount arguments bound only `/usr/bin`, `/usr/lib`, `/lib64`, the current Node executable, `/dev`, a fresh `/tmp` and the workspace at `/work`, and cleared the environment. The permission-modes change (commit `1770d39`) added that confinement to keep the host home and `~/.rill` out of Bash. The older `host` grant ran directly on the host, but no CLI option selected it once the modes replaced `--allow-all`.

Reproduced before the fix by calling `createBashTool(root, "workspace")` in a temporary workspace: `test -e /etc/passwd`, `test -e /root` and `test -d /proc/self` all failed, and `ls /` printed `bin dev lib lib64 runtime tmp usr work`.

## Fix or next step

The Bash tool now runs every granted command through Pi's `createLocalBashOperations` with `/bin/bash` directly on the host from the workspace descriptor, using the runtime environment and network. The permission modes and the Approve for me classifier still decide whether Bash is offered and whether a call needs approval, and the exact-command allowlist still limits `--allow-bash` grants to the listed strings. The dedicated file tools still enforce the workspace path rules. The `workspace` grant value was removed; permission modes grant `host`, and an older client sending the removed value gets the existing restart-chat error.

## Verification

The regression checks observe host paths through the permission and launcher paths. `packages/tools/test/permissions.test.ts` checks that Ask for approval, Approve for me and Full Access grant host Bash, that `/etc/passwd`, `/proc/self`, `/root`, `/tmp` and `/dev/null` are visible, and that a host write outside the workspace succeeds. `packages/tools/test/tools.test.ts` checks the starting directory, inherited `PATH`, host writes, output truncation, timeout and cancellation. `packages/cli/test/permissions.test.ts` runs the scripted `HOST CHECK` and writes `../outside.txt` in Full Access; Approve for me still asks before the same command. `packages/cli/test/chat-work.test.ts` checks host paths and loopback HTTP inside Full Access, and `packages/ai/test/model.test.ts` checks an exact `--allow-bash` command. Those checks fail against the minimal root, which lacks `/etc`, `/proc` and `/root`.

Ran `npm run typecheck` (passed), `npm test -- --test-concurrency=2` (173 passed, 0 failed, 0 skipped), `bash scripts/check` (603 links, passed) and `git diff --check` (passed). The running Midi Rill service did not load the changed terminal modules; its status stayed running on port 42705 with 46 plugins (43 loaded, 3 off, 0 failed, `rill.midi` loaded), loopback HTTP 200 and public HTTP 200. Not run: live provider turns, Termux, SSH or Windows terminals, and an OS-level audit of `~/.rill` or `~/.pi`.

## Lesson

Test a host Bash tool with observable host paths such as `/etc/passwd`, `/proc/self` and `/root` through the public permission mode and launcher, not only workspace-relative effects. Keep permission gating separate from operating-system confinement so each can be checked on its own.
