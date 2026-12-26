import { registry } from "./registry.ts";
import { scenes, startSystems } from "./start-systems.ts";
import { showWorkbench } from "./workbench/show-workbench.ts";

showWorkbench({
  page: document,
  systems: Object.values(await startSystems(document)),
  registry,
  scenes,
});
