import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction, useLinks } from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { composerPart, type ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { primary } from "./contract.ts";
import { midi } from "./plugin.ts";
import { logo } from "./logo.ts";

function Shortcut() {
  const [session] = usePreference(primary);
  const links = useLinks();
  return <div style={{ display: "flex", alignItems: "center", gap: 8, padding: 8 }}>
    <img alt="" src={logo} width={24} height={24} />
    <strong>Midi Rill</strong>
    <details><summary>Memory</summary>Personal memory is disabled until Roam can prevent request replay. No sources can be connected.</details>
    {session && <a style={{ color: "inherit", marginLeft: "auto" }} href={links.href({ kind: "workspace", workspace: session })}>Main chat</a>}
  </div>;
}

function Choose({ where }: ComposerButtonProps) {
  const [current, set] = usePreference(primary);
  const action = useAction();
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
    <ErrorLine text={action.error} />
  </>;
}

export default defineFacet((_host, self) => {
  self.contribute(CodingRailSections, [
    { slot: "header", order: 1, part: midi.id("shortcut"), component: Shortcut },
  ]);
  composerPart(self, { slot: "controls", part: midi.id("choose"), component: Choose });
});
