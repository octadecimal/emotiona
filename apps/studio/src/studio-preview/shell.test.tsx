import { act, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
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

function shell(visible: boolean): ReactElement {
  return (
    <StudioShell
      available={[]}
      draft={createStudioDraft(1, Number, "base")}
      registry={registry}
      source={source}
      modes={[]}
      stage={undefined}
      visible={visible}
      onStage={() => undefined}
      exitButton={null}
    />
  );
}

function scrollTo(y: number) {
  act(() => {
    Object.defineProperty(window, "scrollY", { value: y, configurable: true });
    window.dispatchEvent(new Event("scroll"));
  });
}

it("condenses the sticky chrome with hysteresis", () => {
  scrollTo(0);
  const { container } = render(shell(true));
  const chrome = container.querySelector(".studio-preview-chrome");
  expect(chrome).toHaveAttribute("data-condensed", "false");
  scrollTo(24);
  expect(chrome).toHaveAttribute("data-condensed", "false");
  scrollTo(25);
  expect(chrome).toHaveAttribute("data-condensed", "true");
  scrollTo(10);
  expect(chrome).toHaveAttribute("data-condensed", "true");
  scrollTo(3);
  expect(chrome).toHaveAttribute("data-condensed", "false");
  scrollTo(0);
});

it("publishes the sticky height only while visible", () => {
  scrollTo(0);
  const root = document.documentElement;
  const { rerender, unmount } = render(shell(true));
  expect(root.style.getPropertyValue("--studio-preview-sticky-height")).toMatch(
    /^\d+(\.\d+)?px$/u,
  );
  expect(root.style.scrollPaddingTop).toContain(
    "--studio-preview-sticky-height",
  );
  rerender(shell(false));
  expect(root.style.getPropertyValue("--studio-preview-sticky-height")).toBe(
    "",
  );
  expect(root.style.scrollPaddingTop).toBe("");
  rerender(shell(true));
  expect(
    root.style.getPropertyValue("--studio-preview-sticky-height"),
  ).not.toBe("");
  unmount();
  expect(root.style.getPropertyValue("--studio-preview-sticky-height")).toBe(
    "",
  );
  expect(root.style.scrollPaddingTop).toBe("");
});
