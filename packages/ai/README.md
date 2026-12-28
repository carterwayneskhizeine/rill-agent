# Model access

The [Pi adapter](src/pi-model.ts) implements [ModelAdapter](src/model.ts) for every Rill turn. The [credential reader](src/auth.ts) resolves access for the selected provider at execution time. A saved task uses the same adapter and never persists a provider key in its checkpoint. See [provider configuration](../../docs/cli.md#provider-keys-and-thinking).
