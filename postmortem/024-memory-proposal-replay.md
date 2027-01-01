# A greeting recreated a dismissed memory proposal

In a disposable Roam session, the scripted provider called memory_remember.
The owner dismissed the proposal and sent “Hello”. The server created the
same proposal again with the greeting’s input ID. No record was saved.

The worker resolved old tool calls while preparing provider requests.
The server treated every resolution as a new proposal. Only live tool
execution now requests creation. Evidence checks compare the pending turn,
action, target, revision and text and report an expired proposal on mismatch.

The [Roam test](../packages/cli/test/memory-roam.test.ts) checks that an
ordinary tool still works after a proposal and that dismissal survives the
next greeting.
