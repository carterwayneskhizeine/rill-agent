import { join } from "node:path";
import { Store } from "../../src/memory/store.ts";

export function openStore() {
  const root = process.env.RILL_TRIAL_DIR;
  if (!root || process.cwd() !== join(root, "work")) throw Error("Use the isolated trial workspace");
  return new Store(join(root, "data"), process.env.RILL_DB, process.env.RILL_KNOWLEDGE);
}
