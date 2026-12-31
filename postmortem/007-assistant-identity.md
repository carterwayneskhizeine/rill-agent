# The model inferred its identity or permissions from a Skill

## Date, affected version, status

2026-12-28, base `45f391b`. Corrected in the final OpenCode Go terminal trial.

## What happened

The owner reported that Rill introduced itself as a coding assistant running in Orca. The first synthetic trial with a built-in identity produced the name Rill but still attributed workspace access to Orca. A subsequent trial correctly described Orca as optional but claimed write access in a read-only launch. The trial workspace had a simulated Orca Skill and ordinary Rill file-reading tools.

## Cause

The original main prompt could start with Skill metadata and workspace context alone. It did not identify the assistant. The initial correction identified Rill but left the model to infer how the workspace was supplied and what access it had.

## Fix

The [shared main prompt](../packages/agent/src/system-prompt.ts) identifies Rill and the selected model and states the current workspace file access. The runtime enforces the actual tool grants independently.

## Verification

Run `node --test packages/cli/test/identity.live.ts` with the OpenCode Go key and tmux. The current fixture uses a calendar guide to check the same boundary without naming a development platform. In the original trial, DeepSeek Flash identified Rill, named the configured provider and model, distinguished Pi and Orca, and described only read access in the synthetic workspace. The same session rendered at 40, 60, 80 and 120 columns. The [scripted request test](../packages/cli/test/chat-resources.test.ts) compares the two terminal clients' actual prompts and checks their tool declarations. Live identity trials used one provider and a simulated Skill.

## Lesson

Use an ordinary introduction and a direct question about the model when validating identity. Check claims about enabled integrations and permissions against the tools declared for that turn.
