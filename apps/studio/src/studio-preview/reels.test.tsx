import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { resolveLines } from "../round-contract/resolution";
import { createStudioDraft } from "./draft";
import { decodeLinesDraft, linesAuthoringJson } from "./lines-draft";
import { orchardLines } from "./lines-starter";
import { studioPreviewRegistry } from "./production";
import { StudioShell } from "./shell";
import { ReelsEditor } from "./reels-editor";

it("resizes a mixed bank atomically and shows a two-stop strip in all three rows", async () => {
  const user = userEvent.setup();
  const initial = decodeLinesDraft(orchardLines);
  const draft = createStudioDraft(initial, decodeLinesDraft, "base");
  render(
    <ReelsEditor
      available={["game"]}
      draft={draft}
      inspect={draft.select}
      openStage={() => undefined}
      stage="game"
    />,
  );
  await user.click(screen.getByText("Configure lengths"));
  await user.selectOptions(screen.getByLabelText("Resize scope"), "all");
  const lengths = [6, 72, 100, 48, 120];
  for (const [reel, length] of lengths.entries()) {
    fireEvent.change(screen.getByLabelText(`Reel ${reel + 1} length`), {
      target: { value: String(length) },
    });
  }
  await user.click(screen.getByRole("button", { name: "Apply lengths" }));
  expect(
    draft.revision.get().value.strips.map((strip) => strip.length),
  ).toEqual(lengths);
  expect(draft.history.get().position).toBe(1);
  expect(draft.revision.get().value.strips[0]).toEqual(
    initial.strips[0]?.slice(0, 6),
  );
  await user.selectOptions(screen.getByLabelText("Resize scope"), "one");
  fireEvent.change(screen.getByLabelText("Reel 1 length"), {
    target: { value: "2" },
  });
  await user.click(screen.getByRole("button", { name: "Apply lengths" }));
  const bank = within(screen.getByRole("group", { name: "Reel bank" }));
  expect(
    bank.getByRole("button", { name: /Reel 1, stop 1, Cherry, visible top/ }),
  ).toBeVisible();
  expect(
    bank.getByRole("button", { name: /Reel 1, stop 2, Bell, visible middle/ }),
  ).toBeVisible();
  expect(
    bank.getByRole("button", {
      name: /Reel 1, stop 1, Cherry, visible bottom/,
    }),
  ).toBeVisible();
});

it("scrubs across the seam without changing the draft, then swaps and undoes one revision", async () => {
  const user = userEvent.setup();
  const initial = decodeLinesDraft(orchardLines);
  const draft = createStudioDraft(initial, decodeLinesDraft, "base");
  const hash = async () =>
    (await resolveLines(linesAuthoringJson(draft.revision.get().value)))
      .mathHash;
  const originalHash = await hash();
  draft.recordEstimate(draft.revision.get());
  const source = studioPreviewRegistry.sources[0]!;
  render(
    <StudioShell
      available={["game"]}
      draft={draft}
      registry={studioPreviewRegistry}
      source={source}
      modes={studioPreviewRegistry.modes(initial)}
      stage="game"
      visible
      onStage={() => undefined}
      exitButton={null}
    />,
  );

  await user.click(screen.getByRole("button", { name: "Reels" }));
  const board = screen.getByRole("group", { name: "Reel bank" });
  const slider = screen.getByRole("slider", { name: "Center stop" });
  fireEvent.input(slider, { target: { value: "10" } });
  expect(
    await within(board).findByRole("button", {
      name: "Reel 1, stop 1, Cherry, visible bottom, wrap",
    }),
  ).toBeVisible();
  expect(await hash()).toBe(originalHash);
  expect(draft.revision.get().id).toBe(0);
  expect(draft.estimatesStale.get()).toBe(false);
  expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();

  await user.click(
    within(board).getByRole("button", { name: /^Reel 1, stop 9, Seven/ }),
  );
  await user.click(screen.getByRole("button", { name: "Swap this stop" }));
  await user.click(
    within(board).getByRole("button", { name: /^Reel 1, stop 10, Cherry/ }),
  );
  expect(draft.revision.get().value.strips[0]?.slice(-2)).toEqual([
    "cherry",
    "seven",
  ]);
  expect(await hash()).not.toBe(originalHash);
  expect(draft.history.get().position).toBe(1);
  expect(draft.estimatesStale.get()).toBe(true);
  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(await hash()).toBe(originalHash);
  expect(draft.estimatesStale.get()).toBe(false);
  expect(slider).toHaveValue("10");
});

it("clears applied limits on one reel and restores them on undo", async () => {
  const user = userEvent.setup();
  const initial = decodeLinesDraft({
    ...orchardLines,
    lockedStops: [{ reel: 0, stop: 0 }],
    reelConstraints: [{ reel: 0, counts: [{ symbolId: "bell", count: 2 }] }],
    reelWeights: [0, 1].map((reel) => ({
      reel,
      rows: [
        {
          symbolId: "diamond",
          weight: 7,
          minSeparation: 1,
          maxStack: 1,
          maxVisible: 2,
        },
      ],
    })),
  });
  const draft = createStudioDraft(initial, decodeLinesDraft, "base");
  render(
    <ReelsEditor
      available={["game"]}
      draft={draft}
      inspect={draft.select}
      openStage={() => undefined}
      stage="game"
    />,
  );
  await user.click(screen.getByText("Weights and arrangement"));
  const clear = screen.getByRole("button", {
    name: "Clear arrangement limits",
  });
  const addAdjacentDiamond = (current: typeof initial) => ({
    ...current,
    strips: current.strips.map((strip, reel) =>
      reel === 0
        ? strip.map((id, stop) => (stop === 3 ? "diamond" : id))
        : strip,
    ),
  });
  expect(() => decodeLinesDraft(addAdjacentDiamond(initial))).toThrow(
    /violates an applied cyclic/,
  );
  await user.click(clear);
  const cleared = draft.revision.get().value;
  expect(cleared.strips).toEqual(initial.strips);
  expect(cleared.lockedStops).toEqual(initial.lockedStops);
  expect(cleared.reelConstraints).toEqual(initial.reelConstraints);
  expect(cleared.cellWeights).toEqual(initial.cellWeights);
  expect(cleared.reelWeights?.[1]).toEqual(initial.reelWeights?.[1]);
  expect(screen.getByLabelText("Diamond weight")).toHaveValue(7);
  expect(() => decodeLinesDraft(addAdjacentDiamond(cleared))).not.toThrow();
  act(() => draft.undo());
  expect(draft.revision.get().value).toEqual(initial);
  expect(
    screen.getByRole("button", { name: "Clear arrangement limits" }),
  ).toBeVisible();
});
