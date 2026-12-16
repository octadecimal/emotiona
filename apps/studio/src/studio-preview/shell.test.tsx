import { act, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { createStudioDraft } from "./draft";
import type { StudioRegistry, StudioSource } from "./registry";
import { StudioShell } from "./shell";

const source: StudioSource = {
  id: "status-test",
  name: "Status test",
  label: "Start status test",
  kind: "custom",
  input: () => 1,
};

const registry: StudioRegistry<number> = {
  capabilities: new Set(),
  decode: Number,
  modes: () => [],
  sources: [source],
  editors: {},
  panels: {},
};

it("reports save state, outdated estimates and unapplied input independently", () => {
  const draft = createStudioDraft(1, Number, "base");
  draft.recordEstimate(draft.revision.get());
  render(
    <StudioShell
      available={[]}
      draft={draft}
      registry={registry}
      source={source}
      modes={[]}
      stage={undefined}
      visible
      onStage={() => undefined}
      exitButton={null}
      saved
    />,
  );

  act(() => draft.edit("Change test draft", () => 2));
  expect(screen.getByText("Unsaved changes")).toBeVisible();
  expect(screen.getByText("Estimates stale")).toBeVisible();

  act(() => draft.markSaved(draft.revision.get().value));
  expect(screen.queryByText("Unsaved changes")).toBeNull();
  expect(screen.getByText("All changes saved")).toBeVisible();
  expect(screen.getByText("Estimates stale")).toBeVisible();

  act(() => draft.setPending(true, "game"));
  expect(screen.getByText("Unapplied inspector changes")).toBeVisible();
  expect(screen.getByText("Applied changes saved")).toBeVisible();
  expect(screen.getByText("Estimates stale")).toBeVisible();

  act(() => draft.discardPending());
  expect(screen.queryByText("Unapplied inspector changes")).toBeNull();
  expect(screen.getByText("All changes saved")).toBeVisible();

  act(() => draft.recordEstimate(draft.revision.get()));
  expect(screen.queryByText("Estimates stale")).toBeNull();
  expect(screen.getByText("All changes saved")).toBeVisible();
});
