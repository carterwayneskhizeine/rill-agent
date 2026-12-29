import assert from "node:assert/strict";
import { test } from "node:test";
import { identity } from "../../midi/identity.ts";
import { renderIdentity } from "../../midi/prompt.ts";

test("Midi changes only the platform introduction and preserves current runtime guidance", () => {
  const intro = "You are Pi, the agent of Pi Roam. Everything beyond its base comes from plugins.";
  const guidance = " For questions about Pi, read the docs.\n\nRuntime location for this worker.";
  const rendered = renderIdentity(intro + guidance);
  assert.ok(rendered.startsWith(identity));
  assert.ok(rendered.endsWith(guidance));
  assert.doesNotMatch(rendered, /You are Pi/);
  assert.equal(renderIdentity(rendered), rendered);
  assert.equal(renderIdentity(rendered).split("You are Rill").length, 2);
  assert.doesNotMatch(renderIdentity(intro), /Runtime location/);
  assert.ok(renderIdentity(undefined).startsWith(identity));
});
