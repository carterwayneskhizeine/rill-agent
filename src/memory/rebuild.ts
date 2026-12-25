import type { Store } from "./store.ts";

export function rebuild(store: Store) {
  try {
    console.log("Indexed records", store.rebuild());
  } finally {
    store.close();
  }
}
