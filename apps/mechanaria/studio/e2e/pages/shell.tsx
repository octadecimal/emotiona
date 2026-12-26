import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Page } from "../../src/page.tsx";
import type { View } from "../../src/view.ts";

const edit: View = {
  id: "test-edit",
  title: "Test edit",
  place: "rail",
  Component(props) {
    if (Object.keys(props).join() !== "studio")
      throw new Error("A view only receives its studio.");
    return (
      <button
        type="button"
        onClick={() => {
          const problems = props.studio.document.run({
            command: "set-reference",
            at: { link: "frontend/children/hud", name: "bet.root" },
            target: { scene: "pocket-table", element: "balance-readout" },
          });
          if (problems.length) throw new Error(JSON.stringify(problems));
        }}
      >
        Move bet readout
      </button>
    );
  },
};

const root = document.querySelector("#root");
if (!root) throw new Error("The test page has no root.");
createRoot(root).render(
  <StrictMode>
    <Page extraViews={[edit]} />
  </StrictMode>,
);
