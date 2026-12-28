import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { credential } from "./auth.ts";
import type { ModelAdapter } from "./model.ts";

function findModel(models: ReturnType<typeof builtinModels>, model: string) {
  const slash = model.indexOf("/");
  if (slash <= 0) return;
  return models.getModel(model.slice(0, slash), model.slice(slash + 1));
}

export function piAdapter(thinking?: string) {
  const models = builtinModels();
  const providers = [...new Set(models.getModels().map(m => m.provider))]
    .filter(id => models.getProvider(id)?.auth.apiKey?.login).sort();
  const adapter: ModelAdapter = {
    list: () => models.getModels().map(m => m.provider + "/" + m.id).sort(),
    capabilities(model) {
      const selected = findModel(models, model);
      if (!selected) return;
      return {
        name: selected.name, contextWindow: selected.contextWindow, maxTokens: selected.maxTokens,
        reasoning: selected.reasoning, thinkingLevels: getSupportedThinkingLevels(selected),
      };
    },
    open({ model, sessionId, signal }) {
      const selected = findModel(models, model);
      if (!selected) return { error: "Unknown model. Use --list." };
      const provider = model.slice(0, model.indexOf("/"));

      if (!providers.includes(provider)) return { error: "Choose a provider with API key support." };
      const levels = getSupportedThinkingLevels(selected);
      const level = levels.find(item => item === thinking);
      if (thinking !== undefined && (!level || !selected.reasoning)) {
        return { error: selected.reasoning ? "Choose a thinking level from " + levels.join(", ") + "." :
          "This model does not support thinking settings." };
      }
      let auth;
      try { auth = credential(provider); }
      catch (error) { return { error: (error as Error).message }; }
      const { apiKey, variable } = auth;
      if (!apiKey) return { error: "Set " + variable + " or use /login in chat." };

      const reasoning = level === "off" ? undefined : level;
      // Bind the key to the selected provider for the entire turn.
      return {
        selected, reasoning,
        stream: (context, options) => models.streamSimple(selected, context, {
          ...options, reasoning, apiKey, sessionId, signal, maxRetries: 0, identity: { client: "rill" },
        }),
      };
    },
  };
  return Object.assign(adapter, {
    providers,
    thinking() { return thinking; },
    setThinking(value?: string) { thinking = value; },
  });
}
