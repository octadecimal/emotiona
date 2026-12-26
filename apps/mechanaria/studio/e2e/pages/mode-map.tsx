// The studio with a button that goes to a step, until a view of the round does.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Page } from "../../src/page.tsx";
import type { View } from "../../src/view.ts";
import { views } from "../../src/views.ts";

const withSteps: readonly View[] = [
  ...views,
  {
    id: "steps",
    title: "Steps",
    place: "dock",
    Component: ({ studio }) => (
      <button type="button" onClick={() => studio.preview.jumpTo(8)}>
        Go to step 8
      </button>
    ),
  },
];

const root = document.querySelector("#root");
if (!root) throw new Error("The test page has no root.");
createRoot(root).render(
  <StrictMode>
    <Page extraViews={withSteps} />
  </StrictMode>,
);
