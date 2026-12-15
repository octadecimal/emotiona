import { act, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { expect, it } from "vitest";
import { SymbolsScene } from "./SymbolsScene";
import type { TourScene } from "../scene";
import type { SymbolCardId } from "./cards";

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
