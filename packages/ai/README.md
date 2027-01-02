# Model access

Pi AI supplies the model catalog, reasoning options and provider protocols. Both the [local turn](../agent/src/local-turn.ts) and the [Durable conversation adapter](../agent/src/conversation.ts) bind each run to its current credential and stream progress. The [Pi adapter](src/pi-model.ts) provides model selection and powers the optional chat suggestion request in both modes. The [credential reader](src/auth.ts) resolves a locally stored key or the selected provider's launch key. See [provider configuration](../../docs/cli.md#provider-keys-and-thinking).
