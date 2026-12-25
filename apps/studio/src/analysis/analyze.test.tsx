import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { cloneElement } from "react";
import { expect, it, vi } from "vitest";
import { analyzeView } from "../model/analyze-view";
import { sectionChangeIsAutomatic } from "../model/automatic-section";
import { createStudioDraft } from "../model/draft";
import { decodeLinesDraft } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import {
  useGenerationSelection,
  verifyGenerationSelection,
} from "../runs/selection";
import { Analyze } from "./analyze";

vi.mock("../runs/selection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../runs/selection")>()),
  useGenerationSelection: vi.fn(),
  verifyGenerationSelection: vi.fn(),
}));

vi.mock("./read-run", () => ({
  readAnalysisRun: vi.fn(() => new Promise(() => {})),
}));

const active = {
  id: "a".repeat(32),
  inputDigest: "b".repeat(64),
  resultDigest: "c".repeat(64),
};

function setup(saved: readonly (typeof active)[]) {
  const select = vi.fn();
  const selection = {
    owner: "analysis-owner",
    storage: "memory",
    current: active,
    report: null,
    saved,
    select,
    remember: vi.fn(),
  } as const;
  vi.mocked(useGenerationSelection).mockReturnValue(selection);
  const draft = createStudioDraft(
    decodeLinesDraft(orchardLines),
    decodeLinesDraft,
    "picker",
  );
  const view = (
    <Analyze
      draft={draft}
      stage="analyze"
      available={[]}
      inspect={vi.fn()}
      openStage={vi.fn()}
    />
  );
  return { ...render(view), view, draft, selection, select };
}

it("shows the active Run even when there are no saved options", () => {
  setup([]);
  const picker = screen.getByRole("combobox", { name: "Run" });
  expect(picker).toHaveValue(active.id);
  expect(within(picker).getAllByRole("option")).toHaveLength(1);
});

it("keeps an evicted Run selected and verifies switching to the newest saved run", async () => {
  const user = userEvent.setup();
  const newest = { ...active, id: "0".repeat(32) };
  const saved = [
    newest,
    ...Array.from({ length: 15 }, (_, index) => ({
      ...active,
      id: (index + 1).toString(16).padEnd(32, "d"),
    })),
  ];
  const { view, selection, select, rerender } = setup(saved);
  const picker = screen.getByRole("combobox", { name: "Run" });
  expect(picker).toHaveValue(active.id);
  expect(within(picker).getAllByRole("option")).toHaveLength(17);

  const verify = vi.mocked(verifyGenerationSelection);
  verify.mockRejectedValueOnce(new Error("The run belongs to another owner."));
  await user.selectOptions(picker, newest.id);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The run belongs to another owner.",
  );
  await waitFor(() => expect(picker).toHaveValue(active.id));
  expect(verify).toHaveBeenCalledWith(
    newest,
    selection.owner,
    expect.any(AbortSignal),
  );
  expect(select).not.toHaveBeenCalled();

  await user.selectOptions(picker, newest.id);
  await waitFor(() => expect(select).toHaveBeenCalledWith(newest, undefined));
  vi.mocked(useGenerationSelection).mockReturnValue({
    ...selection,
    current: newest,
  });
  rerender(cloneElement(view));
  expect(screen.getByRole("combobox", { name: "Run" })).toHaveValue(newest.id);
  expect(
    within(screen.getByRole("combobox", { name: "Run" })).getAllByRole(
      "option",
    ),
  ).toHaveLength(16);
});

it("marks the section it opens for a changed result as automatic", () => {
  const { view, draft, selection, rerender } = setup([]);
  const section = analyzeView(draft);
  section.set("Sessions");
  const changes: [string, boolean][] = [];
  section.subscribe(() =>
    changes.push([section.get(), sectionChangeIsAutomatic()]),
  );
  for (const current of [{ ...active, id: "0".repeat(32) }, null]) {
    vi.mocked(useGenerationSelection).mockReturnValue({
      ...selection,
      current,
    });
    rerender(cloneElement(view));
  }
  expect(changes).toEqual([
    ["Overview", true],
    ["Parameter Sweep", true],
  ]);
  section.set("Compare Runs");
  expect(changes.at(-1)).toEqual(["Compare Runs", false]);
});
