import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import type { ModelAdapter } from "./model.ts";

function findModel(models: ReturnType<typeof builtinModels>, model: string) {
  const slash = model.indexOf("/");
  if (slash <= 0) return;
  return models.getModel(model.slice(0, slash), model.slice(slash + 1));
}

export function piAdapter(): ModelAdapter {
  const models = builtinModels();
  return {
    list: () => models.getModels().map(m => m.provider + "/" + m.id).sort(),
    capabilities(model) {
      const selected = findModel(models, model);
      if (!selected) return;
      return {
        contextWindow: selected.contextWindow, maxTokens: selected.maxTokens,
        reasoning: selected.reasoning, thinkingLevels: getSupportedThinkingLevels(selected),
      };
    },
    open({ model, sessionId, signal }) {
      const selected = findModel(models, model);
      if (!selected) return { error: "Unknown model. Use --list." };
      const provider = model.slice(0, model.indexOf("/"));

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
