import { piAdapter } from "../../ai/src/pi-model.ts";

export interface LaunchSettings {
  keys: Record<string, string>;
  maxCalls?: number;
  model?: string;
  systemPrompt: string;
  skillDirs: string;
  history: boolean;
}

export function launchSettings(): LaunchSettings {
  const keys: Record<string, string> = Object.create(null);
  for (const provider of piAdapter().providers) {
    const value = process.env[provider.toUpperCase().replace(/-/g, "_") + "_API_KEY"];
    if (value) keys[provider] = value;
  }
  const maxCalls = process.env.RILL_MAX_CALLS;
  if (maxCalls !== undefined && (!/^[1-9]\d*$/.test(maxCalls) || !Number.isSafeInteger(Number(maxCalls)))) {
    throw new Error("Set RILL_MAX_CALLS to a positive integer.");
  }
  return {
    keys, maxCalls: maxCalls === undefined ? undefined : Number(maxCalls), model: process.env.RILL_MODEL,
    systemPrompt: process.env.RILL_SYSTEM_PROMPT ?? "", skillDirs: process.env.RILL_SKILLS_DIRS ?? "",
    history: process.env.RILL_HISTORY === "1",
  };
}
