import { defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, section, wrapSection } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { midi } from "./plugin.ts";
import { renderIdentity } from "./prompt.ts";

export default defineFacet((_host, self) => {
  self.contribute(HarnessPlugins, [
    defineExtension({
      name: midi.id("identity"),
      sections: [
        section("rill_model", ({ agent }) => agent.model
          ? `Current model: ${agent.model.modelId}. When asked, give this ID. Do not infer a provider from it.`
          : "The current model is unknown. Do not guess."),
      ],
      wraps: [
        wrapSection("identity", base => ({
          ...base,
          render: async (input, context) =>
            renderIdentity(await base.render(input, context)),
        })),
      ],
    }),
  ]);
});
