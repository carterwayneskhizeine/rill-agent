import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import type { ModelAdapter } from "./model.ts";

export function piAdapter(): ModelAdapter {
  const models = builtinModels();
  return {
    list: () => models.getModels().map(m => m.provider + "/" + m.id).sort(),
    open({ model, sessionId, signal }) {
      const slash = model.indexOf("/");
      const provider = model.slice(0, slash);
      const selected = slash > 0 && models.getModel(provider, model.slice(slash + 1));
      if (!selected) return { error: "Unknown model. Use --list." };

      const variable = provider.toUpperCase().replace(/-/g, "_") + "_API_KEY";
      const apiKey = process.env[variable]?.trim();
      if (!apiKey) return { error: "Set " + variable + "." };

      // Bind the key to the selected provider for the entire turn.
      return {
        selected,
        stream: (context, options) => models.streamSimple(selected, context, {
          ...options, apiKey, sessionId, signal, maxRetries: 0, identity: { client: "rill" },
        }),
      };
    },
  };
}
