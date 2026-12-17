# Architecture

The [README](../README.md) defines the product. The [roadmap](phase.md) sets the order in which the design is tested.

## Agent runtime

Rill embeds and extends the [Pi coding agent SDK](reference/pi/README.md). It reuses Pi's model integrations, agent loop, coding tools, and context and session support. Rill supplies the desktop experience, long-lived task state, preference and Skill management, policy enforcement, and coordination across devices and bots. Before a tool runs, Rill applies the [execution rules](behavior.md#act-under-standing-rules) and records the decision and its reason.

Rill uses three extension mechanisms for different jobs.

- A Pi extension is code that runs inside the harness process and can hook into the loop or add tools. Rill loads only trusted extensions that work in its host. Extensions that depend on Pi's terminal UI need an adaptation to work in Rill.
- A [Skill](behavior.md#learn-reusable-procedures) gives the agent instructions for a repeatable procedure.
- An MCP integration gives the agent access to a service's tools through a standard protocol. Tool calls and any credentials they need remain subject to Rill's execution rules.

## Service, workspaces, and devices

The owner hosts a service that stays available independently of any desktop or phone client. The service keeps sessions, task progress, pending decisions, and results, including references to files on the execution host. Desktop and phone clients use the same task interface to view that state and send requests and decisions. The selected execution host supplies the project's files and runs its commands. Opening a file stored only on a connected device requires that device to be reachable.

The cloud workspace runs on the owner's hosted infrastructure and can keep working while the user's devices are away. Its runner is isolated and unprivileged. The runner enforces resource limits and access to files, tools, and the network independently of the model. Access to host directories and credentials requires an explicit grant. When a project lives on a connected device, its files and commands stay there, and the device's runner enforces the access allowed for that workspace.

The user installs a Rill client or a headless service on a computer, in WSL, or on a VPS. Signing in to the same Rill account registers the device, and the device initiates the connection back to the service. The user selects a device by name, grants access to the workspaces and tools Rill may use there, and can revoke that access. Once registered, the device is available by name whenever its service is online and authorized. SSH is an optional way to reach other hosts. Registered devices require no repeated entry of SSH addresses or passwords.

## Interruption and recovery

- When a viewing client disconnects, work can continue on the execution host. On reconnect, the client opens the same task and retrieves its current state and any updates it missed.
- When an execution host goes offline, Rill shows that work is waiting on that host. Rill checks the status of any interrupted action when the host reconnects before continuing there. Work stays with its selected workspace.
- When the service restarts, it restores the task from its saved state. If an interrupted write or command might have finished, Rill checks the actual result before retrying. When the result cannot be established, Rill reports the uncertainty and waits for a decision.
- Cancellation stops Rill from starting new steps and asks the runner to stop work already in progress. Rill shows when a stop is still pending, including when the host cannot be reached, and reports completed changes or uncertain effects. Revoking a device grant prevents further steps under that grant.

## Project bots and delegation

The user can create a bot for a project responsibility and configure its model, instructions, and allowed workspaces, devices, and tools. Each bot has its own sessions and memory. The user can talk to a bot directly or ask the main agent to hand it part of a task.

The main agent gives the bot a brief with the relevant context. Delegated work can use only the permissions shared by the request and the bot's configuration. The main agent tracks the delegated task and brings its result or any unresolved question back to the original task. The user can open the delegated session to see what the bot did.
