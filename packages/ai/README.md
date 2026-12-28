# Model access

Pi AI supplies the model catalog, reasoning options and provider protocols. The [Durable conversation adapter](../agent/src/conversation.ts) binds each run to its current credential and streams progress. The [Pi adapter](src/pi-model.ts) provides model selection and powers the optional chat suggestion request. The [credential reader](src/auth.ts) resolves a locally stored key or the selected provider's launch key. See [provider configuration](../../docs/cli.md#provider-keys-and-thinking).
