import { openStore } from "./config.ts";

const store = openStore();
try {
  console.log("Indexed records", store.rebuild());
} finally {
  store.close();
}
