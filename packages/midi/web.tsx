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
    {session && <a style={{ color: "inherit", marginLeft: "auto" }} href={links.href({ kind: "workspace", workspace: session })}>Main chat</a>}
  </div>;
}

function Choose({ where }: ComposerButtonProps) {
  const [current, set] = usePreference(primary);
  const action = useAction();
  const session = where.session;
  if (!session) return null;
  if (current === session) return <span>Rill · Main chat</span>;
  return <>
    <button type="button" disabled={action.pending} onClick={() => action.run(ctx => set(session, ctx))}>
      Set as main chat
    </button>
    <ErrorLine text={action.error} />
  </>;
}

export default defineFacet((_host, self) => {
  self.contribute(CodingRailSections, [
    { slot: "header", order: 1, part: midi.id("shortcut"), component: Shortcut },
  ]);
  composerPart(self, { slot: "below", part: midi.id("choose"), component: Choose });
});
