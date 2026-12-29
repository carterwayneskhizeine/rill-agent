import { defineFacet } from "@earendil-works/pi-roam/v1";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { primary } from "./contract.ts";

export default defineFacet((_host, self) => {
  self.contribute(Preferences, [primary]);
});
