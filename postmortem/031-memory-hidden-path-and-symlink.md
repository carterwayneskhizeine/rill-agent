# Memory Git could stage a symbolic link and hidden paths escaped normalization

## Date, affected version, status

2027-01-01, Step 2g development. Resolved for the reproduced cases.

## What happened

A synthetic memory folder contained a symbolic link to a file outside the store and a symbolic link to a directory outside the store. The store refused some direct reads and writes, but `git add -A` during commit could still stage a symbolic link as a `120000` tree entry, recording a path outside the memory tree. Separately, a path such as `.git/config.md` passed the lightweight hidden-path check because only the `.pi` name was rejected.

## Cause

`normalizeMemoryPath` checked one forbidden segment instead of all dot-prefixed segments. `commitMemoryTree` removed paths outside its tree filter after staging but did not reject non-regular files, symbolic links, hard links or missing entries already in the index.

## Fix or next step

Path normalization rejects every dot-prefixed segment and still refuses absolute paths, parent traversal, extra depth and Skill paths. After staging, the Git commit removes cached entries whose worktree object is missing, not a regular file, a symbolic link or a hard link. Store reads and searches skip links and imports only regular files inside the root.

## Verification

Run `node --test packages/cli/test/memory-memfs.test.ts packages/cli/test/memory.test.ts`. The synthetic test checks that the outside file and directory remain unreadable, unsearchable and unchanged, that writes through the link fail, that a normal note still commits, and that no `120000` entry appears in `git ls-tree`. A platform without symbolic links was not tested.

## Lesson

Check resolved filesystem object types at the boundary that writes Git objects. A path string check is not a confinement check.
