import { openStore } from "./config.ts";
import { rebuild } from "./memory/rebuild.ts";

rebuild(openStore());
