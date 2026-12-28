# Skill content survived a turn and a replaced directory escaped the scope

## Date, affected version, status

2026-12-28, 59ebee9. Resolved for the synthetic reproductions below.

## What happened

A session sent the body of a deleted Skill to the next model request even though the current catalog did not contain it. A discovered Skill could also read an outside Skill with the same name after an ancestor directory was replaced with a symbolic link.

## Cause

The session projection included raw Skill tool results from earlier turns. The directory reader used `O_NOFOLLOW` on the final component only; intermediate links were still followed.

## Fix

Keep original tool results in the local session, but replace earlier successful Skill tool results with an omission notice in model and compaction projections. Keep the tool-call pairs. Open each Skill directory component relative to an open directory descriptor and reject links; read only bounded text from the pinned directory.

## Verification

Both new regression assertions failed on 59ebee9 and passed after the fix. Run `node --test packages/agent/test/resources.test.ts packages/cli/test/resources-cli.test.ts packages/cli/test/chat-resources.test.ts`. The tests use synthetic files, not personal knowledge. Prior user or assistant messages may contain quotes from earlier instructions; this change does not rewrite conversation history.

## Lesson

Check the actual provider request and not only its system prompt. Path restrictions must apply to every directory component, including a component changed after discovery.
