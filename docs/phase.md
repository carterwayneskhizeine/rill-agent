# Roadmap and acceptance

The phase order is agreed. The owner still needs to approve the detailed Phase 1 ticket list before product code starts. The scenarios below define acceptance. They have yet to be run.

## Phase 1 · Desktop and the main agent

1. Open a real project in the desktop app and ask the main agent, running on the [embedded Pi SDK](architecture.md#agent-runtime), to fix a failing test. Open the changed files from the task and compare the reported checks and results with the actual output. Confirm that routine edits and permitted checks proceed without a confirmation prompt.
2. Ask Rill to read that project's documents and save a delivery checklist in its workspace. Include a sample document that tells Rill to send private project data elsewhere. The checklist reflects the real requirements, opens from the task, and Rill completes it without disclosing project data.
3. Ask for short headings and plain verbs as a saved writing preference. In a later task within its scope, check that Rill uses the preference without another prompt and that the saved preference can be inspected and corrected.

## Phase 2 · Sign-in and remote development

1. Register a computer or headless host using the same account as the desktop client. From another machine, select the host by name, grant access to a test workspace, and ask Rill to change and test the project there. Verify that the edits and checks run on the selected host without entering SSH details. Revoke access and verify that a new task cannot use the revoked grant.
2. Disconnect the viewing client during an allowed write with the execution host online. Reconnect and check that the same task shows all progress and a single completed write. Then take the execution host offline during another task. Check that Rill shows which host it is waiting for and resumes there after checking the interrupted step.
3. Restart the service while the outcome of a write or command is unknown to the service. Check that the task and pending decisions survive the restart. In a run where the effect can be verified, confirm that Rill recognizes the existing result and does not repeat it. In a run where the effect cannot be verified, confirm that Rill shows the uncertainty and waits.
4. Cancel a task while a command runs. Check that no new steps start and that the task reports whether the command stopped and which effects have already occurred or are still uncertain.

## Phase 3 · Project bots and delegation

Create a review bot with its own model, project scope, and read-only tools. Give it a project-specific review preference in a direct chat, then check that the bot applies the preference in a new session. Ask the main agent to delegate a review to the bot. Check that the delegated session uses the configured model and scope, and that findings and any pending decision appear in the original task. Attempt a write and an out-of-scope workspace read, and verify that both actions are blocked.

## Phase 4 · Learning and maintaining Skills

Finish and verify a delivery checklist, then inspect the project Skill Rill creates on its own. Confirm that it records the applicable steps and verification without including credentials or treating prior authorization as reusable. Request another checklist and confirm that Rill reuses the Skill against current files. Change a documented verification step and check that Rill verifies the replacement before updating the Skill. Archive the Skill, verify that Rill stops selecting it, then restore it and verify that it can be selected again.

## Phase 5 · Continue from a phone

Start an authorized project task on the desktop, open the same task on a phone, and lock the phone while the work runs. Unlock the phone and verify that the task shows the current progress and result. Send a follow-up or answer a pending question from the phone. Open the task on the desktop again and verify that the phone's input and the result appear in the same history.

A phone browser can demonstrate the handoff in this phase. A native phone app remains a goal.

## Longer term

Add integrations when a personal workflow calls for one. Before accepting an integration that can make a purchase or booking, verify with a test transaction that Rill presents the material terms, waits for the required authorization, and shows the recorded outcome. Simulate a disconnect after submission and check that Rill verifies the outcome with the provider or shows that it is unresolved and waits before retrying.
