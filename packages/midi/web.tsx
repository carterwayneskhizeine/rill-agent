import { ButtonLink, IconButton, Tooltip } from "@earendil-works/elanor-react";
import { defineFacet, type ViewId } from "@earendil-works/pi-roam/v1";
import { Apps, ErrorLine, appView, homePath, useAction, useLinkHref, useLinks, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { composerPart, type ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { primary } from "./contract.ts";
import { ActivityIcon, ActivityPage, activityApp } from "./activity-view.tsx";
import { coordinatorHref, coordinatorInstalled } from "./coordinator.ts";
import { messages } from "./messages.ts";
import { midi } from "./plugin.ts";
import { logo } from "./logo.ts";

function useCoordinatorHref() {
  const apps = useRegistry(Apps);
  const href = useLinkHref();
  return coordinatorHref(apps, app => href(homePath([], app as ViewId)));
}

function useActivityHref() {
  const apps = useRegistry(Apps);
  const href = useLinkHref();
  return coordinatorInstalled(apps) ? href(homePath([], activityApp)) : undefined;
}

function Shortcut() {
  const [session] = usePreference(primary);
  const links = useLinks();
  const coordinator = useCoordinatorHref();
  const activity = useActivityHref();
  return <div style={{ display: "flex", alignItems: "center", gap: 8, padding: 8 }}>
    <img alt="" src={logo} width={24} height={24} />
    <strong>Midi Rill</strong>
    {(session || coordinator || activity) && <span style={{ display: "flex", alignItems: "center", gap: 8, marginLeft: "auto" }}>
      {activity && <a data-midi-activity="" style={{ color: "inherit" }} href={activity}>Activity</a>}
      {coordinator && <a style={{ color: "inherit" }} href={coordinator}>Coordinator</a>}
      {session && <a style={{ color: "inherit" }} href={links.href({ kind: "workspace", workspace: session })}>Main chat</a>}
    </span>}
  </div>;
}

function Choose({ where }: ComposerButtonProps) {
  const [current, set] = usePreference(primary);
  const action = useAction();
  const coordinator = useCoordinatorHref();
  const session = where.session;
  if (!session) return null;
  const selected = current === session;
  const label = selected ? "Main chat" : "Set as main chat";
  return <>
    <Tooltip.Root>
      <Tooltip.Trigger render={
        <IconButton
          aria-label={label}
          aria-pressed={selected}
          aria-disabled={selected || action.pending}
          hierarchy="tertiary"
          semantic={selected ? "information" : "neutral"}
          onClick={() => {
            if (!selected && !action.pending) action.run(ctx => set(session, ctx));
          }}
        />
      }>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24"
          fill={selected ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
          <path d="m12 2 3 6.4 7 1-5 5 .9 7-5.9-3.3-6 3.3 1-7-5-5 7-1Z" />
        </svg>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner side="top">
          <Tooltip.Popup>{label}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
    {selected && coordinator && (
      <ButtonLink
        data-midi-coordinator=""
        density="compact"
        hierarchy="tertiary"
        href={coordinator}
        iconStart={
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24"
            fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 4v10a4 4 0 0 0 4 4h8" />
            <path d="M6 8h8a4 4 0 0 1 4 4v4" />
            <circle cx="18" cy="18" r="2" />
            <circle cx="6" cy="4" r="2" />
          </svg>
        }
      >Coordinator</ButtonLink>
    )}
    <ErrorLine text={action.error} />
  </>;
}

export default defineFacet((_host, self) => {
  self.contribute(CodingRailSections, [
    { slot: "header", order: 1, part: midi.id("shortcut"), component: Shortcut },
  ]);
  composerPart(self, { slot: "controls", part: midi.id("choose"), component: Choose });
  appView(self, { id: activityApp, title: messages.message("activity"), icon: ActivityIcon, component: ActivityPage });
});
