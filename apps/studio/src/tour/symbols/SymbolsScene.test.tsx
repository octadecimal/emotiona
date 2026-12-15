import { act, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { expect, it } from "vitest";
import { SymbolsScene } from "./SymbolsScene";
import type { TourScene } from "../scene";
import type { SymbolCardId } from "./cards";
import { symbolCards } from "./cards";
import type { SceneCard } from "../scene";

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

it("clears a pending Symbols view when the Guide cancels preparation", async () => {
  const ref = createRef<TourScene<SymbolCardId>>();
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
  const ref = createRef<TourScene<SymbolCardId>>();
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
