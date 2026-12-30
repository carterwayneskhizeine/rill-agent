export const COORDINATOR_APP = "badlogic.coordinator.app";
export const COORDINATOR_WORKSPACE_KIND = "badlogic.coordinator.workspace";
export const COORDINATOR_REPORT_KIND = "badlogic.coordinator.report";

type RegisteredAppsLike = { readonly byId: ReadonlyMap<string, unknown> };

/** Whether the installed Coordinator plugin registers its app. */
export function coordinatorInstalled(apps: RegisteredAppsLike | undefined): boolean {
  return apps?.byId.has(COORDINATOR_APP) === true;
}

/** The Coordinator app's home link while the installed plugin registers its app. */
export function coordinatorHref(
  apps: RegisteredAppsLike | undefined,
  link: (app: string) => string,
): string | undefined {
  return coordinatorInstalled(apps) ? link(COORDINATOR_APP) : undefined;
}
