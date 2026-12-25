# The engine check

> Historical source reading and engine-check measurement for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), written for an earlier research project. The original scripts are not part of Rill; these are recorded results and test conditions, not new checks.

The first executable check of the earlier project's Phase 1 (the earlier project's phase plan, "Dependencies, not calendar"). It starts the engine in a container on the `acp` profile, in the position the gateway will hold — a parent process that talks to it over the Agent Client Protocol on stdio — and goes through everything the earlier project needs of it. It is run by hand on the pilot host, and run again whenever the engine's release changes.

## What it checks

Every line of the check's output ends in `ok` or `FAIL`; the exit code is 0 only when each one is `ok`.

| Check | How it is seen |
|:--|:--|
| The engine starts and answers `initialize` | The first answer arrives, with protocol version 1. |
| A session is created | `session/new` returns a session. The output names the model the profile's row selects and every model the engine offers for the key. |
| A model is chosen for the session | `session/set_config_option` selects the model named by `ENGINE_CHECK_MODEL`, and the engine's answer shows it selected. |
| A prompt is answered and its updates arrive | A prompt asks for one made-up word; the turn ends with `end_turn` and the text carries the word. |
| The agent calls the test plugin's tool | A prompt asks for one call of the test plugin's tool. The `tool_call` and `tool_call_update` updates arrive, the tool's result carries its unique marker, and the answer repeats that marker — which the model could not know without the tool's real result. |
| A running turn is cancelled and it stops | A prompt asks the agent to run `sleep 137` in the foreground. 1.5 s after the tool call starts, `session/cancel` is sent: the turn must end with `cancelled`, and the command must be gone within 20 s. If the agent starts the command as a background job instead, the check fails and says so: that is another case, the one recorded below. |
| The session is still usable after a cancelled turn | One more prompt is answered. |
| The engine process listens on no port | No TCP socket in the listening state is held by the engine or by any process under it. |
| The test plugin is loaded, not refused | The engine's stderr carries no line about a skipped bundle or a disabled plugin. |
| After a restart the session is listed | The session is closed and the engine leaves on the end of stdin; a new engine process lists the session. |
| After a restart the session resumes with its history | `session/resume` takes the session back, and a prompt asks for a codeword the first message of the session gave. |
| After a restart the tool call is in the history | A prompt asks what the tool returned; the answer carries the tool's marker. |

Recorded, not asserted:

- a prompt on the model the profile's row names, before another model is chosen;
- the reasoning efforts the engine offers;
- how the text of a long answer arrives: in how many blocks, and when. The engine puts a block on the wire when a message is committed;
- a cancel while a long answer is being written;
- a command the agent starts as a background job, followed to see what stops it. A turn's cancel does not own it;
- whether a user service manager answers in the container. The engine's strongest fence for a command needs one; without it a command runs in a plain process group;
- whether the session also resumes after the engine is killed outright, and how many engine processes are left a second after such a kill;
- how the engine process leaves on the end of stdin;
- how much memory the engine holds, and how long each step took;
- whether the engine asked for a permission, and whether anything other than a protocol frame came out on its stdout.

## Measured numbers

Taken on 2026-11-29 on the pilot host: the engine release npm published as `latest` that day (0.2.2-rc.5), Node.js 24.22.3, pnpm 12.23.0, the container of 3 GB and 2 CPUs, and the model `deepseek-flash`. Each figure is the range over seven runs; the check as it is now passed whole in its last two.

| Measurement | Value |
|:--|:--|
| provisioning, an empty host to a container that holds the engine | 222 s: pool 2 s, bridge 2 s, image copy 15 s, container 30 s, Node.js, pnpm and the engine in the container 172 s |
| engine start to the answer to `initialize` | 3.4–4.0 s; 9.7 s on the first start of a new profile |
| a one-word answer | 0.9–2.5 s |
| one call of the plugin's tool, the answer included | 1.8–4.6 s |
| `session/cancel` to its answer | 11–18 ms, with a command running and with the model writing alike; the foreground command was gone within 3 ms |
| an answer of 3,800–4,300 characters | 8.6–9.3 s, one block that arrived at the end |
| a background job after its turn | still running, and until `session/close` |
| engine memory with no turn in flight, after about ten turns | 221–345 MB resident |
| the engine's exit on the end of stdin | code 0 |
| a session after the engine was killed outright | resumes and answers |

## Pieces

| File | What it is |
|:--|:--|
| `provision.sh` | On the host. Creates the storage pool, the bridge, the two firewall rules, the default profile's devices, the image and the container, each only when it is missing; then installs Node.js, pnpm and the engine (`@deepseek-ai/dsh@latest`) in the container. |
| `run.sh` | On the host. Reads the key, copies the check's files into the container, packs the test plugin and installs it into the engine's `acp` profile, reads the profile back, and runs the check with the key on its stdin. |
| `check.ts` | In the container: the check itself. TypeScript that Node.js runs as it is — nothing is installed for it. It refuses to start unless `run.sh` started it. |
| `test-plugin/` | The smallest plugin in the shape the earlier project's design asks for: a bundle with one row and one tool, its engine packages declared as peers and no `engines.dsh` (the earlier project's architecture document, "Engine"). |
| `teardown.sh` | On the host. Removes what `provision.sh` created: the container alone, or with `--all` everything. |

## Running it

```
sudo bash scripts/engine-check/provision.sh
sudo bash scripts/engine-check/run.sh
sudo bash scripts/engine-check/teardown.sh --all
```

`run.sh` takes the key file as its only argument and the model as `ENGINE_CHECK_MODEL`. Both scripts before `teardown.sh` are safe to repeat: provisioning changes nothing it finds, and `run.sh` takes an earlier copy of the plugin out of the profile before it installs this one.

The original experiment stored its evidence in a dedicated directory under `/var/lib/`: `check-<time>.log` (the check's output, ending in one `SUMMARY` line of JSON), `composed-config-<time>.yaml` (the profile as the engine composes it), `plugin-install-<time>.log`, `provision.log`, `timings.tsv` and `facts.env`. No secret is among them.

## The key

`run.sh` reads `DEEPSEEK_API_KEY` from the owner's file at run time. The key lives in one shell variable that is never printed and never exported. It leaves the host only on the stdin of the check inside the container, and from there it goes only into the engine's environment: it is not written to a file in the container, not to any log, and not to any repository. `check.ts` removes it from anything of the engine's output that it shows, and `run.sh` removes it from the check's log should it ever appear there.

## What it changes on the host, and what it leaves alone

`provision.sh` creates the storage pool `local` (zfs, 20 GB), the bridge `lxdbr0` (10.216.0.1/24 with NAT), two rules in the iptables `FORWARD` chain scoped to that bridge by name, the default profile's root disk and network card, the image `pilot-base` (ubuntu:24.04) and the container `pilot-user-01` (3 GB of memory, 2 CPUs). It lowers the limit of the zfs cache to 1 GiB when it is higher, for this boot only.

It leaves out what the pilot provisioned for itself (the earlier project's LXC pilot report): no `br_netfilter`, no rule between two containers, no nginx on the host, no `dsh web` and no token in the container, and no port opened to the outside — the check talks to the engine over stdio and nothing listens.

`teardown.sh --all` returns the host to how it was — container, rules, devices, image, bridge and pool — and stops before any part that something else has come to use. The logs stay.
