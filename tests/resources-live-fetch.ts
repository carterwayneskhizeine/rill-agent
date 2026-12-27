// Loaded only in the live resource acceptance child. Records request bodies and forwards to the provider.
import { appendFileSync } from "node:fs";
import { join } from "node:path";

const originalFetch = globalThis.fetch;

globalThis.fetch = async (input, init) => {
  const request = input instanceof Request ? input : new Request(input, init);
  const copy = request.clone();
  try {
    const body = await copy.json();
    appendFileSync(join(process.env.HOME!, "live-resource-requests"), JSON.stringify({
      url: request.url,
      started: Date.now(),
      model: body.model,
      system: body.messages?.find((message: { role: string }) => message.role === "system")?.content ?? "",
      messages: body.messages ?? [],
      tools: (body.tools ?? []).map((tool: { function?: { name?: string }; name?: string }) => tool.function?.name ?? tool.name),
      maxTokens: body.max_tokens ?? body.max_completion_tokens,
    }) + "\n");
  } catch {
    // The request log must not block the provider call.
  }
  return originalFetch(request);
};
