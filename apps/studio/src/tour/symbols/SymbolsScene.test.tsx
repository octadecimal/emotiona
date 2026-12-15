import { act, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { expect, it, vi } from "vitest";
import { SymbolsScene } from "./SymbolsScene";
import type { SymbolsSceneHandle } from "./SymbolsScene";
import type { SymbolCardId } from "./cards";
import { symbolCards } from "./cards";
import type { SceneCard } from "../scene";
import { applyStudyAction, studyChoice, studyInput } from "./exercise-study";

it("updates the scene from a recorded learner choice before the Guide advances", async () => {
  const ref = createRef<SymbolsSceneHandle>();
  render(<SymbolsScene ref={ref} />);
  const scene = ref.current!;
  const guide = new AbortController();
  const bounds = [new DOMRect(0, 0, 320, 100)];
  const layout = vi
    .spyOn(HTMLElement.prototype, "getClientRects")
    .mockReturnValue(
      Object.assign(bounds, { item: (index: number) => bounds[index] ?? null }),
    );
  try {
    let preparation!: Promise<void>;
    act(() => {
      preparation = scene.prepare("symbols-rules", 0, guide.signal, false);
    });
    await preparation;
    await expect(
      scene.exercise("symbols-rules", 0, guide.signal, "Ways"),
    ).rejects.toThrow("outside the recorded");
    expect(
      screen.getByRole("region", { name: "Example grid" }),
    ).toHaveTextContent("10× normalized return on 2 staked");
    await act(async () => {
      await expect(
        scene.exercise("symbols-rules", 0, guide.signal, "Any Pays"),
      ).resolves.toContain("Four lemons");
    });
    expect(
      screen.getByRole("region", { name: "Example grid" }),
    ).toHaveTextContent("20× normalized return on 1 staked");
  } finally {
    guide.abort();
    layout.mockRestore();
  }
});

it("requires each recorded change before reaching the final comparison", () => {
  const cards: readonly SceneCard<SymbolCardId>[] = symbolCards;
  const prompts = cards.flatMap((card) => card.details ?? [card]);
  expect(prompts.map(({ exercise }) => exercise === true)).toEqual([
    false,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    false,
  ]);
  expect(
    prompts.filter(({ exercise }) => exercise).map(({ next }) => next),
  ).toEqual([
    "Switch to Any Pays",
    "Restore Lines",
    "Generate Lines run",
    "Open seed 48,362",
    "Raise Cherry to 11",
    "Generate variant",
    "Switch to Fixed Payouts",
  ]);
});

it("carries validated recorded results through both runs and the baseline choice", async () => {
  const signal = new AbortController().signal;
  const lines = studyInput("symbols-rules", 0);
  const anyPays = await applyStudyAction(lines, signal, "Any Pays");
  const forecast = await applyStudyAction(anyPays.stage, signal, "Lines");
  const generated = await applyStudyAction(forecast.stage, signal);
  const seed = await applyStudyAction(generated.stage, signal);
  expect(seed.stage).toMatchObject({ kind: "seed", seed: 48_362 });
  expect(studyChoice(seed.stage)?.current).toBe("10");
  const revised = await applyStudyAction(seed.stage, signal, "11");
  const variant = await applyStudyAction(revised.stage, signal);
  expect(variant.stage).toMatchObject({
    kind: "compare",
    active: {
      sourceRunId: "source",
      submitted: { run: { retained: { count: 17 } } },
    },
  });
  expect(studyChoice(variant.stage)?.current).toBe("Source Lines run");
  const fixed = await applyStudyAction(variant.stage, signal, "Fixed Payouts");
  expect(fixed.stage).toMatchObject({
    kind: "compare",
    baseline: { id: "fixed", result: { retained: { count: 20 } } },
  });
});

it("clears a pending Symbols view when the Guide cancels preparation", async () => {
  const ref = createRef<SymbolsSceneHandle>();
  render(<SymbolsScene ref={ref} />);
  const scene = ref.current!;
  const guide = new AbortController();
  const pending = act(() =>
    scene.prepare("symbols-forecast", 1, guide.signal, false),
  );
  const rejected = expect(pending).rejects.toHaveProperty("name", "AbortError");
  guide.abort();
  await rejected;
  await act(() => Promise.resolve());
  expect(
    screen.getByRole("region", { name: "Midnight Valley Symbols sample" }),
  ).toBeEmptyDOMElement();
});

it("aborts pending work and clears the scene when it exits", async () => {
  const ref = createRef<SymbolsSceneHandle>();
  render(<SymbolsScene ref={ref} />);
  const scene = ref.current!;
  const guide = new AbortController();
  let pending!: Promise<void>;
  act(() => {
    pending = scene.prepare("symbols-compare", 1, guide.signal, false);
  });
  expect(
    screen.getByRole("region", { name: "Variant vs. fixed payouts" }),
  ).toBeVisible();
  const rejected = expect(pending).rejects.toHaveProperty("name", "AbortError");
  await act(async () => {
    scene.exit();
    scene.exit();
    await rejected;
  });
  expect(
    screen.getByRole("region", { name: "Midnight Valley Symbols sample" }),
  ).toBeEmptyDOMElement();
});
