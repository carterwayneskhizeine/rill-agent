import { join } from "node:path";
import { Store } from "./memory/store.ts";

export function openStore() {
  const { RILL_CLI_HOME, RILL_CLI_DB, RILL_CLI_KNOWLEDGE } = process.env;
  if (!RILL_CLI_HOME || !RILL_CLI_DB) throw Error("Use the rill launcher");
  return new Store(join(RILL_CLI_HOME, "notes"), RILL_CLI_DB, RILL_CLI_KNOWLEDGE || undefined);
}
