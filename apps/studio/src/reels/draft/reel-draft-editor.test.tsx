import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openReelDraft } from "./draft";
import { reelFixtureClient, reelScenarios } from "./fixture-client";
import { ReelDraftEditor } from "./reel-draft-editor";
import type { ReelForecast } from "./wire";

const { spec, forecast } = reelScenarios.reference;
const initial = openReelDraft(spec);
const panel = () =>
  within(screen.getByRole("region", { name: "Current draft forecast" }));

async function debounce() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(150);
  });
}

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("ignores both superseded completions after A → B → A and makes no requests for window or art changes", async () => {
  vi.useFakeTimers();
  const pending: {
    resolve: (result: ReelForecast) => void;
    signal: AbortSignal;
  }[] = [];
  const forecastCall = vi.fn(
    (_: unknown, signal: AbortSignal) =>
      new Promise<ReelForecast>((resolve) => pending.push({ resolve, signal })),
  );
  const planCall = vi.fn(reelFixtureClient.plan);
  render(
    <ReelDraftEditor
      initial={initial}
      initialForecast={forecast}
      client={{ forecast: forecastCall, plan: planCall }}
    />,
  );
  await debounce();
  const track = within(screen.getByRole("region", { name: "Reel 2" }));
  fireEvent.click(track.getByRole("button", { name: "Stop 1, A" }));
  fireEvent.click(screen.getByRole("button", { name: "Move down" }));
  await debounce();
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await debounce();
  expect(pending).toHaveLength(3);
  const [oldA, oldB, currentA] = pending;
  expect(oldA?.signal.aborted).toBe(true);
  expect(oldB?.signal.aborted).toBe(true);
  expect(currentA?.signal.aborted).toBe(false);
  await act(() => Promise.resolve(oldA?.resolve(forecast)));
  await act(() => Promise.resolve(oldB?.resolve(forecast)));
  expect(
    panel().getByText("Calculating the current forecast…"),
  ).toBeInTheDocument();
  expect(panel().queryByText("23.4375%")).not.toBeInTheDocument();
  await act(() => Promise.resolve(currentA?.resolve(forecast)));
  expect(panel().getByText("23.4375%")).toBeInTheDocument();
  await debounce();
  expect(planCall).toHaveBeenCalledTimes(1);
  fireEvent.click(track.getByRole("button", { name: "Next window stop" }));
  fireEvent.change(screen.getByRole("combobox", { name: "Symbol art" }), {
    target: { value: "star" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "Symbol name" }), {
    target: { value: "Cherry" },
  });
  await debounce();
  expect(forecastCall).toHaveBeenCalledTimes(3);
  expect(planCall).toHaveBeenCalledTimes(1);
});

it("opens and reopens an invalid raw draft without erasing it or its valid baseline", async () => {
  vi.useFakeTimers();
  const draft = {
    ...initial,
    symbols: initial.symbols.map((symbol) => ({
      ...symbol,
      tiers: symbol.tiers.map((tier) => ({ ...tier, award: "-" })),
    })),
  };
  const forecastCall = vi.fn(reelFixtureClient.forecast);
  render(
    <ReelDraftEditor
      initial={initial}
      initialEditor={draft}
      initialForecast={forecast}
      client={{ ...reelFixtureClient, forecast: forecastCall }}
    />,
  );
  expect(
    within(screen.getByRole("region", { name: "Baseline forecast" })).getByText(
      "23.4375%",
    ),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("textbox", { name: "Award 1 (× stake)" }),
  ).toHaveValue("-");
  expect(screen.getByRole("button", { name: "Apply draft" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Close editor" }));
  fireEvent.click(screen.getByRole("button", { name: "Reopen editor" }));
  expect(
    screen.getByRole("textbox", { name: "Award 1 (× stake)" }),
  ).toHaveValue("-");
  expect(screen.getByRole("alert")).toHaveTextContent("A award");
  await debounce();
  expect(forecastCall).not.toHaveBeenCalled();
});
