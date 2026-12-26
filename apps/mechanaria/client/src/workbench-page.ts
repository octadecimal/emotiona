import { createStandInNetwork } from "mechanaria-engine-core/systems/frontend/network";
import loss from "mechanaria-pocket-lines/math/rounds/loss.json" with { type: "json" };
import win from "mechanaria-pocket-lines/math/rounds/win.json" with { type: "json" };
import { registry } from "./registry.ts";
import { scenes, startSystems } from "./start-systems.ts";
import { bankOf } from "./workbench/sounds.ts";
import { showWorkbench } from "./workbench/show-workbench.ts";

// There is no backend here, so this only says what was asked for.
const network = createStandInNetwork((bet) =>
  note("network", "was asked for a round", { bet }),
);
const note = showWorkbench({
  page: document,
  systems: [
    ...Object.values(
      await startSystems(document, { bank: bankOf(registry), scenes: {} }),
    ),
    network,
  ],
  registry,
  scenes,
  rounds: { win, loss },
});
