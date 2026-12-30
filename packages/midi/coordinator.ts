export const COORDINATOR_APP = "badlogic.coordinator.app";

type RegisteredAppsLike = { readonly byId: ReadonlyMap<string, unknown> };

/** The Coordinator app's home link while the installed plugin registers its app. */
export function coordinatorHref(
  apps: RegisteredAppsLike | undefined,
  link: (app: string) => string,
): string | undefined {
  return apps?.byId.has(COORDINATOR_APP) ? link(COORDINATOR_APP) : undefined;
}
