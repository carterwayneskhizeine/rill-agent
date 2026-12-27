import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import type { Usage } from "@earendil-works/pi-ai";
import type { ModelAdapter, TokenUsage } from "./model.ts";

function tokens(usage: Usage): TokenUsage {
  const { input, output, cacheRead, cacheWrite, reasoning, totalTokens } = usage;
  return { input, output, cacheRead, cacheWrite, reasoning, total: totalTokens };
}

export function piAdapter(): ModelAdapter {
  const models = builtinModels();
  return {
    list: () => models.getModels().map(m => m.provider + "/" + m.id).sort(),
    async stream({ model, prompt, signal, sessionId }, onText) {
      const slash = model.indexOf("/");
      const provider = model.slice(0, slash);
      const selected = slash > 0 && models.getModel(provider, model.slice(slash + 1));
      if (!selected) return { reason: "error", error: "Unknown model. Use --list." };

      const variable = provider.toUpperCase().replace(/-/g, "_") + "_API_KEY";
      const apiKey = process.env[variable]?.trim();
      if (!apiKey) return { reason: "error", error: "Set " + variable + "." };
      if (signal.aborted) return { reason: "aborted" };

      // Provider errors can contain request bodies or headers. Keep them out of diagnostics.
      const failure = "Model request failed. Check credentials, connectivity and provider availability.";
      try {
        const events = models.streamSimple(selected, {
          messages: [{ role: "user", content: prompt, timestamp: Date.now() }],
        }, { apiKey, signal, sessionId, maxRetries: 0 });
        for await (const event of events) {
          if (signal.aborted) return { reason: "aborted" };
          if (event.type === "text_delta") onText(event.delta);
          if (event.type === "done") return { reason: event.reason, usage: tokens(event.message.usage) };
          if (event.type === "error") return {
            reason: event.reason, usage: tokens(event.error.usage),
            error: event.reason === "error" ? failure : undefined,
          };
        }
        return { reason: "error", error: "Stream ended without a result." };
      } catch {
        return signal.aborted ? { reason: "aborted" } : { reason: "error", error: failure };
      }
    },
  };
}
