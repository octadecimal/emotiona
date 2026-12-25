import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { createStudioDraft } from "../../model/draft";
import type { StudioRegistry, StudioSource } from "../../model/registry";
import { StageHeader } from "./header";

const selection = vi.hoisted((): { value?: unknown } => ({}));
vi.mock("../../runs/selection", () => ({
  useGenerationSelection: () => selection.value,
}));

const source: StudioSource = {
  id: "subtitle",
  name: "Subtitle test",
  label: "Start",
  kind: "custom",
  input: () => 1,
};

function subtitle(text: string | undefined, run: boolean) {
  selection.value = run
    ? { report: {}, current: { id: "abcdef0123456789" } }
    : undefined;
  const registry: StudioRegistry<number> = {
    capabilities: new Set(),
    decode: Number,
    modes: () => [],
    sources: [source],
    editors: {},
    panels: {},
    contextualHelp: true,
    ...(text !== undefined && { stageSubtitle: () => text }),
  };
  const { container, unmount } = render(
    <StageHeader
      phone={false}
      inspectorVisible
      draft={createStudioDraft(1, Number, "base")}
      registry={registry}
      source={source}
      sandbox={false}
      heading={{ current: null }}
      actions={null}
      title="Overview"
      stage="targets"
      modes={undefined}
    />,
  );
  const line = container.querySelector(".studio-shell-shead-sub");
  const content = line?.textContent;
  unmount();
  return content;
}

it.each([
  // An empty subtitle draws no line and never falls back to the game's name.
  ["", false, undefined],
  ["", true, "Selected run abcdef01"],
  ["Text", false, "Text"],
  ["Text", true, "Text · Selected run abcdef01"],
  [undefined, false, "Subtitle test"],
])("reads %j with a selected run: %s", (text, run, expected) => {
  expect(subtitle(text, run)).toBe(expected);
});
