import { RuntimeNotRunningError, stopRuntime } from "./runtime-client.ts";

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "stop") {
  console.error("rill runtime stop is now rill app-server daemon stop --force.");
  try {
    await stopRuntime(true);
    process.exitCode = 0;
  } catch (error) {
    if (error instanceof RuntimeNotRunningError) process.exitCode = 0;
    else {
      console.error(error instanceof Error ? error.message : "Cannot stop the Rill app server.");
      process.exitCode = 1;
    }
  }
} else {
  console.error([
    "rill runtime has been replaced by the Rill app server daemon.",
    "Use: rill app-server daemon start|status|restart|stop",
    "Plain rill, rill chat and rill model run locally without the app server.",
  ].join("\n"));
  process.exitCode = 2;
}
