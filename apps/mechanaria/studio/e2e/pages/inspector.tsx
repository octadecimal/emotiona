import { Inspector } from "mechanaria-studio-inspector";
import { openStandIn, standInGame } from "mechanaria-studio-editing/stand-in";
import { createRoot } from "react-dom/client";
import { Shell } from "../../src/shell.tsx";

const { studio } = await openStandIn({
  document: {
    ...standInGame,
    frontend: {
      ...standInGame.frontend,
      children: {
        counter: {
          library: "stand-in-counter",
          version: "1.0.0",
          settings: { start: "900719925474099301234567890" },
          references: { root: { scene: "main", element: "counter" } },
        },
      },
    },
  },
});
studio.selection.select({ kind: "module", path: "frontend/children/counter/" });
const root = document.querySelector("#root");
if (!root) throw new Error("The test page has no root.");
createRoot(root).render(
  <Shell
    studio={studio}
    views={[
      {
        id: "inspector",
        place: "inspector",
        title: "Inspector",
        Component: Inspector,
      },
    ]}
    tools={<button onClick={() => studio.document.undo()}>Undo</button>}
  >
    {null}
  </Shell>,
);
