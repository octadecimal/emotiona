// The workbench with libraries that a test makes up, over the real systems.
import {
  createRunning,
  defineGroup,
  defineModule,
} from "mechanaria-engine-core/contract";
import { stage } from "mechanaria-engine-core/systems/frontend/stage";
import { scenes, startSystems } from "../../src/start-systems.ts";
import { showWorkbench } from "../../src/workbench/show-workbench.ts";

const about = "Only for this test.";
const version = "0.1.0";

const readout = defineModule(
  {
    name: "mechanaria-readout-frontend",
    version,
    title: "Readout",
    about,
    settings: {
      amount: {
        type: "field",
        title: "Shows",
        of: "money",
        default: "shown.win",
      },
    },
    references: {
      root: { kind: "element", title: "Root" },
      value: { kind: "element", title: "Value", part: "value" },
    },
    triggers: {
      tint: {
        with: { color: { type: "text" }, wide: { type: "boolean" } },
        finishes: "tinted",
      },
    },
    events: { tinted: { with: { color: { type: "text" } } } },
  },
  (context, descriptor) => {
    const { model, references } = context;
    const value = context.system(stage).element(references["value"]);
    const drawing = value?.attachDrawing();
    const text = value?.attachText({ size: 30, color: "#ffffff" });
    const write = () => text?.write(model.read("shown.win") as string);
    model.subscribe(["shown.win"], write);
    return createRunning(descriptor, () => ({
      triggers: {
        tint({ color, wide }) {
          if (value && wide) {
            drawing?.draw([
              { shape: "rectangle", ...value.rest, fill: color as string },
            ]);
          }
          return { color: color as string };
        },
      },
      snap: () => drawing?.draw([]),
    }));
  },
);

const deaf = defineModule(
  { name: "mechanaria-deaf-frontend", version, title: "Deaf", about },
  (context, descriptor) => {
    context.system({ descriptor: { ...stage.descriptor, name: "smell" } });
    return createRunning(descriptor, () => ({ triggers: {} }));
  },
);

const both = defineGroup({
  name: "mechanaria-both-frontend",
  version,
  title: "Both",
  about,
  children: {
    left: { library: "mechanaria-readout-frontend", version },
    right: { library: "mechanaria-readout-frontend", version },
  },
});

showWorkbench({
  page: document,
  systems: Object.values(await startSystems(document)),
  registry: [readout, deaf, both],
  scenes,
});
