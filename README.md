# rill-agent

Rill is a self-hosted personal AI assistant. Its own agent runtime works in an always-available cloud workspace, and its desktop and phone clients can continue the same task. Rill learns how you write and code, and carries out routine work under your standing rules without asking again.

## First acceptance test

On a phone, ask Rill to read a project's documents and write a delivery checklist. The task continues when the phone locks. Open the desktop app and find the completed file, written under the project rules without a confirmation prompt. The [first acceptance test](docs/phase.md) also checks preference reuse, forbidden actions, and recovery after a disconnect or restart.

## What Rill builds

- The runtime owns the agent loop, conversation state, [execution rules and preferences](docs/behavior.md), cancellation, and recovery.
- The cloud runner uses a separate, unprivileged workspace. It does not mount host directories or credentials by default.
- The desktop and phone clients use one task protocol. The first phone client can be a website to test task handoff; a native phone app remains a goal.

Pi is the first reference for the loop and tools. Rill does not run on the Pi CLI. PiBot, Orca, vps2desktop, and midi-loop are references, not product dependencies. The first release serves one person. It does not add multiple tenants, broad background research, or multiple agents.

This repository contains documentation. It has no runtime or installed product dependencies. Start with the [project guide](AGENTS.md), [first acceptance test](docs/phase.md), and [reference index](docs/reference/README.md).
