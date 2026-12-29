# Ultimate and Roam extension points

Read [HazAT/ultimate](https://github.com/HazAT/ultimate/tree/389b531d5b59ebe3cba911c169be2e90cc767cc9) on 2026-12-29 at the head of `roam`, commit `389b531d5b59ebe3cba911c169be2e90cc767cc9`. The paths below refer to that checkout. The [published Roam API](../pi-roam/public-interfaces.md) and the [runtime checks](../../evaluation.md#midi-rill-identity-and-primary-conversation) determine what Rill uses.

## Identity

In [plugins/agent](https://github.com/HazAT/ultimate/tree/389b531d5b59ebe3cba911c169be2e90cc767cc9/plugins/agent), `plugin.json` identifies the plugin, `plugin.ts` supplies scoped names and `prompt.ts` supplies the text. The worker contributes a Durable extension to `HarnessPlugins`. Its `wrapSection("identity", …)` replaces the renderer and checks the tools before including docs advice. Ultimate also wraps code mode. Midi Rill leaves code mode alone.

Roam re-exports Durable's `defineExtension`, `section` and `wrapSection` through [v1/worker](https://github.com/earendil-works/pi/blob/v1.12.0/apps/roam/src/api/v1/worker.ts). The [docs plugin](https://github.com/earendil-works/pi/blob/v1.12.0/apps/roam/plugins/docs/identity-section.ts) renders static and conditional text together. The API has no separate assistant-name field in that section. The end of the static introduction is release-specific. Recheck the boundary and cold-worker replay when changing Roam.

## One session and a way back

Ultimate's `contract.ts` and `server.ts` expose a standing session. Its `session.ts` recovers interrupted creation by a temporary name. [Setup](https://github.com/HazAT/ultimate/blob/389b531d5b59ebe3cba911c169be2e90cc767cc9/plugins/setup/steps.ts) keeps a global instance and [shell/projects.ts](https://github.com/HazAT/ultimate/blob/389b531d5b59ebe3cba911c169be2e90cc767cc9/plugins/shell/projects.ts) reads its session. Rill needs only the reference. Roam's [personal preferences](https://github.com/earendil-works/pi/tree/v1.12.0/apps/roam/plugins/preferences) already persist one typed value per person.

Ultimate's `plugins/shell/web.tsx` replaces several views and imports branding CSS. Roam's [UI registries](https://github.com/earendil-works/pi/blob/v1.12.0/apps/roam/docs/ui-extension-points.md) allow smaller additions to the rail and composer. These slots do not rename the built-in Home mark, browser title or “Message Pi…” placeholder. The [upstream patch list](https://github.com/HazAT/ultimate/blob/389b531d5b59ebe3cba911c169be2e90cc767cc9/upstream/README.md) also notes that 1.12 can send prompt data to session readers. Keep secrets out of prompts. Rill uses no Ultimate packages, view replacements or core patches.
