# Roam inspected a hidden project directory while listing folders

## Date, affected version, status

2026-12-29, Pi Roam 1.12.0, Rill baseline `f667697`. Mitigated for [sessions without a project](../docs/cli.md#midi-rill). Folder browsing remains open.

## What happened

While choosing a synthetic workspace in Coding, the folder picker listed the workspace's `.pi` directory. A server thread issued `statx` on that directory. The trace showed no access to the MCP file inside it.

## Cause

The picker lists directory entries independently of the disabled Prompt and MCP plugins. The metadata lookup occurred before the worker received a message.

## Fix or next step

Keep project browsing out of the supported flow until the picker can exclude forbidden entries before looking up their metadata.

## Verification

Use the [server trace](../docs/evaluation.md#midi-rill-server-and-owner-access) on a disposable profile. Create an empty `.pi/mcp.json` in a synthetic folder. Choose New project, Choose and Browse, then enter the folder path with a trailing slash. The trace contained the directory lookup. A fresh [conversation without browsing](../docs/evaluation.md#midi-rill-model-and-conversation) read a sibling file without that lookup. No upstream fix was tested.

## Lesson

Trace folder selection separately from worker startup. Include metadata calls even when no configuration file opens.
