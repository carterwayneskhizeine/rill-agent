# Architecture

This design proposal describes what the [first release](phase.md) needs to preserve across sessions and provider changes. The client, model provider, agent harness, execution runtime, storage format, and indexing approach are open choices.

## What persists

| Record | Scope and purpose |
|---|---|
| Saved fact or decision | A user or project fact that can inform future work, such as which folder counts as an archive. |
| Interaction preference | A standing instruction about how the assistant works with the user, such as linking to results in brief updates. A preference can apply across tasks or only within a named project or kind of work. |
| One-time instruction | A direction for a particular task or reply. The task retains it for follow-up while it applies. |
| Task progress | The goal, current scope, observed results, pending decisions, and last verified step. The [activity view](behavior.md#activity) presents this record, and recovery uses it to decide what can continue. |
| Raw conversation | The messages in a conversation. A message can provide context or explain the origin of a record. |
| Authorization | The permission to perform a specific action under the current access and approval rules. See [authorization](behavior.md#authorization). |

## Portable memory files

The user chooses where to keep the files that hold saved facts, decisions, and interaction preferences. The documented layout gives the user enough information to read, edit, correct, delete, back up, and restore those files using ordinary file tools without the original app or provider. A record has readable content, a source the user can recognize, an explicit scope, and enough information to tell when it was saved and whether it is current, superseded, or expired. The source can be a short description such as “confirmed by the user while reviewing the disk report” or a link to material the user keeps. The record remains understandable if a supporting link stops working.

A fresh setup reads the files directly from the user's chosen location or a restored copy. The files carry enough information to apply the saved decision or preference without fetching a provider transcript, resolving a private record ID, or converting a proprietary export. Provider credentials and one-time approvals stay out of this transfer. Task progress and raw conversations are separate records. Memory portability does not depend on moving a running task or its history. Personal files and backups stay outside the open-source repository.

The active files determine which memory belongs in a session. Indexes, cached context, and past summaries are derived views. Rill checks them against the active files before use, drops stale entries after edits, and rebuilds an index from the current files alone. Rill also checks for intervening edits before saving changes to memory, so a stale session cannot overwrite a correction or bring back a deletion. Old conversations, progress records, and backups may still contain an earlier value. They can explain its history but cannot reinstate it as active memory. A user can inspect an older backup before choosing which contents to restore. A backup stays inactive until the user deliberately restores it. See [using and changing memory](behavior.md#memory-and-preferences).

## Trust and permissions

File custody determines where the authoritative copy lives. When the chosen model runs remotely, inference may receive the saved context needed for the current request. Rill selects relevant entries and keeps unrelated records and entire archives out of the request. Local file edits affect later use by Rill. Offline operation and deletion of data previously sent to a provider depend on the chosen setup and provider.

Access to a source, permission to use it in a particular task, and permission to disclose it to another audience are separate decisions. The execution environment must enforce restrictions that require isolation. A model instruction or an in-process check can guide tool calls through an agent harness, while the environment controls what code can actually access. [Pi's extension model](reference/pi/README.md#skill-discovery-and-trust) illustrates why this matters when evaluating a runtime.
