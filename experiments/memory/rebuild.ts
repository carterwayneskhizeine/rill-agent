import { openStore } from "./config.ts";
import { rebuild } from "../../src/memory/rebuild.ts";

rebuild(openStore());
