import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { installContext, refs, type Environment } from "./context.ts";
import { excerpt, type Memory, type Ref, type Store } from "./store.ts";

const fields = {
  date: Type.String({ description: "YYYY-MM-DD" }),
  source: Type.String(),
  text: Type.String(),
  value: Type.Optional(Type.Number({ description: "Required only for metrics" })),
};
const ref = { id: Type.String(), revision: Type.String() };

function result(data: unknown, records: Ref[] = []) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
    details: { refs: refs(records) },
  };
}

export function installMemory(pi: ExtensionAPI, store: Store, environment?: Environment) {
  pi.on("session_shutdown", () => store.close());
  const context = installContext(pi, store, environment);
  // Keep revision-bearing results visible to the context hook. A nested
  // codemode call would return its own result without the memory references.
  const exposure = environment === "cli" ? "model-only" : "direct";

  pi.registerTool({
    name: "remember", label: "Remember", executionMode: "sequential", exposure,
    description: "Save one explicitly requested new note, dated episode or numeric metric with its source.",
    parameters: Type.Object({
      id: Type.String(), scope: environment === "cli" ? Type.Optional(Type.String()) : Type.String(),
      kind: Type.Union([Type.Literal("note"), Type.Literal("episode"), Type.Literal("metric")]),
      ...fields,
    }, { additionalProperties: false }),
    async execute(_, input) {
      const row = store.remember({ scope: "personal", ...input });
      context.written(row);
      return result({ id: row.id, revision: row.revision }, [row]);
    },
  });
  const offset = Type.Optional(Type.Integer({ minimum: 0 }));
  function passages(rows: Memory[], query: string) {
    const hits = context.select(rows.map(row => excerpt(row, query)));
    if (hits.length) return result(hits, hits);
    return result({ matches: [], reason: rows.length ? "Already supplied or budget exhausted" :
      "No match for this query. Other records may exist." });
  }
  pi.registerTool({
    name: "memory_overview", label: "Memory overview", executionMode: "sequential", exposure,
    description: "List scopes and indexed files with counts and titles. Use next as offset.",
    parameters: Type.Object({ offset, limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 20 })) }),
    async execute(_, { offset = 0, limit = 10 }) {
      const { page, ref } = context.overview(offset, limit);
      return result(page, [ref]);
    },
  });
  pi.registerTool({
    name: "memory_read", label: "Read memory", executionMode: "sequential", exposure,
    description: "Read one current passage by ID or exact indexed file from memory_overview. Offset counts passages starting at zero.",
    parameters: Type.Object({ id: Type.Optional(Type.String()), file: Type.Optional(Type.String()), offset }),
    async execute(_, { id, file, offset }) {
      return passages(store.read(id, file, offset), "");
    },
  });
  pi.registerTool({
    name: "recall", label: "Recall", executionMode: "sequential", exposure,
    description: "Search current facts across scopes. Omit scope unless known. Use short words or a question.",
    parameters: Type.Object({ scope: Type.Optional(Type.String()), query: Type.String() }, { additionalProperties: false }),
    async execute(_, { scope, query }) {
      return passages(store.recall(scope, query), query);
    },
  });
  pi.registerTool({
    name: "update", label: "Update", executionMode: "sequential", exposure,
    description: "Apply an explicit correction using the revision from recall. Keep the scope and kind.",
    parameters: Type.Object({ ...ref, ...fields }, { additionalProperties: false }),
    async execute(_, { id, revision, ...change }) {
      const row = store.update(id, revision, change);
      context.written({ id, revision }, row);
      return { ...context.confirmation("update"), details: { refs: refs([row]) } };
    },
  });
  pi.registerTool({
    name: "forget", label: "Forget", executionMode: "sequential", exposure,
    description: "Remove one record from active memory on explicit request using its current revision.",
    parameters: Type.Object(ref, { additionalProperties: false }),
    async execute(_, { id, revision }) {
      store.forget(id, revision);
      context.written({ id, revision });
      return { ...context.confirmation("forget"), details: { removed: id, refs: [] } };
    },
  });
}
