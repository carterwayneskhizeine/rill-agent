# 016 · Bare global launcher printed help

Reported on 2026-12-31, baseline `a360db5`.

## What happened

Running `rill` without arguments from another project printed usage and exited with code zero instead of opening chat in that directory. Explicit chat flags could still start the terminal.

## Cause and fix

The launcher's shell case grouped the empty argument with `-h` and `--help`. Earlier global-launcher tests always passed at least one option, so they missed the zero-argument path. Only the two help flags now take the help branch; an empty argument list enters the same default chat branch as other chat flags.

## Verification

The new test in [permissions.test.ts](../packages/cli/test/permissions.test.ts) uses an installed launcher link, a disposable HOME, and a terminal in a separate project. It failed against the old launcher with the same help output, and passed after the change. It checks that bare `rill` enters a read-only chat, both help flags print usage, and `/quit` restores terminal mode without a model request. The three global-launcher tests passed. No live model request or full test suite was run.

## Lesson

Test the exact public command with zero arguments, not just the default branch with chat flags.
