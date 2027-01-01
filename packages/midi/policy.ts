export type LearningPolicy = {
  scopes: string[];
  provider: string;
  model: string;
  save: "auto" | "review";
  since: number;
};
export type Policy = {
  learning?: LearningPolicy;
  mode: "all" | "ask" | "disabled";
  scopes: string[];
  providers: string[];
  core?: { id: string; revision: string };
};

function validList(list: unknown): list is string[] {
  return Array.isArray(list) && list.length <= 32 &&
    list.every(item => typeof item === "string" && item.length <= 128 && item.trim() && item === item.trim());
}

export function parseLearningPolicy(value: unknown): LearningPolicy | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const item = value as Record<string, unknown>;
  if (!Array.isArray(item.scopes) || item.scopes.length === 0 || item.scopes.length > 32 ||
      !item.scopes.every(scope => typeof scope === "string" && scope.trim() && scope === scope.trim() && scope.length <= 128)) return undefined;
  if (typeof item.provider !== "string" || !item.provider.trim() || item.provider !== item.provider.trim() || item.provider.length > 128) return undefined;
  if (typeof item.model !== "string" || !item.model.trim() || item.model !== item.model.trim() || item.model.length > 128) return undefined;
  if (item.save !== "auto" && item.save !== "review") return undefined;
  if (!Number.isSafeInteger(item.since) || (item.since as number) <= 0) return undefined;
  return { scopes: [...item.scopes] as string[], provider: item.provider, model: item.model, save: item.save, since: item.since as number };
}

export function parsePolicy(raw: string | undefined, strict = false): Policy | undefined {
  if (raw === undefined) return strict ? undefined : { mode: "all", scopes: [], providers: [] };
  try {
    const p = JSON.parse(raw);
    if (["all", "ask", "disabled"].includes(p.mode) && validList(p.scopes) && validList(p.providers) &&
        (!p.core || (typeof p.core.id === "string" && typeof p.core.revision === "string"))) {
      let learning: LearningPolicy | undefined;
      if (p.learning !== undefined) {
        learning = parseLearningPolicy(p.learning);
        if (!learning && strict) return undefined;
      }
      return { mode: p.mode, scopes: p.scopes, providers: p.providers, core: p.core, ...(learning ? { learning } : {}) };
    }
  } catch {}
  return undefined;
}

export type ReviewRunPolicy = {
  provider: string;
  model: string;
  scopes: readonly string[];
  save: string;
  started: number;
};

/** Returns the stored learning policy only when it still authorizes this exact review run. */
export function learningForReviewRun(raw: string | undefined, run: ReviewRunPolicy): LearningPolicy | undefined {
  const policy = parsePolicy(raw, true);
  const learning = policy?.learning;
  if (!policy || !learning) return undefined;
  if (!policy.providers.includes(learning.provider)) return undefined;
  if (learning.provider !== run.provider || learning.model !== run.model || learning.save !== run.save) return undefined;
  if (learning.scopes.length !== run.scopes.length) return undefined;
  const left = [...learning.scopes].sort().join("\u0000");
  const right = [...run.scopes].sort().join("\u0000");
  if (left !== right) return undefined;
  if (run.started < learning.since) return undefined;
  return learning;
}
