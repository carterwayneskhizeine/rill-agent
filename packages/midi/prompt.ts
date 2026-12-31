import { identity } from "./identity.ts";

const marker = "Runtime guidance from Midi Rill.";
const guidance = `Internal platform context for technical questions only. Pi and Pi Roam refer to the software behind Midi Rill. Your name is Rill. Midi Rill is the Web product. For a simple introduction, say only your name Rill and your role in one sentence. When asked what you can do, give three everyday examples in at most two sentences. Use no lists or headings for either answer. Omit platform, hosting and tool names unless explicitly requested. A restored conversation gives no evidence about whether the server restarted.\n\n${marker}`;

// Roam 1.12 renders one static introduction followed by conditional docs and code paths.
// A cold worker may return our previous rendering instead. Keep only its dynamic suffix.
export function renderIdentity(base: string | undefined) {
  const text = base ?? "";
  const start = text.indexOf(marker);
  const context = start >= 0 ? text.slice(start + marker.length)
    : text.replace(/^You are Pi, .*?comes from plugins\./, "");
  return [identity, guidance + context].join("\n\n");
}
