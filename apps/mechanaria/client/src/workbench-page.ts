import loss from "mechanaria-pocket-lines/math/rounds/loss.json" with { type: "json" };
import win from "mechanaria-pocket-lines/math/rounds/win.json" with { type: "json" };
import { registry } from "./registry.ts";
import { scenes, startSystems } from "./start-systems.ts";
import { bankOf } from "./workbench/sounds.ts";
import { showWorkbench } from "./workbench/show-workbench.ts";

showWorkbench({
  page: document,
  systems: Object.values(
    await startSystems(document, { bank: bankOf(registry), scenes: {} }),
  ),
  registry,
  scenes,
  rounds: { win, loss },
});
