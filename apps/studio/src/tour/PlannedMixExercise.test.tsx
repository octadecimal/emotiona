import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, expect, it, vi } from "vitest";
import study from "../../../../docs/solar-ridge/service/study.json";
import {
  beginPayoutPlan,
  createPayoutDraft,
  finishPayoutPlan,
} from "../targets/payout-draft";
import { parseRunSpec, serializeRunSpec } from "../targets/service";
import type { RunSpec } from "../targets/service";
import { PlannedMixExercise } from "./PlannedMixExercise";
import type { ExerciseControls } from "./PlannedMixExercise";

const initial = study.find(({ name }) => name === "initial");
if (!initial) throw new Error("The opening study fixture is missing.");
const openingPlan = {
  ...initial.expectedSummary.plan,
  targetSigma: 5.197055695292768,
  keepPercent: 20,
  limitingBucket: 8,
  rtpContributionPoints: [
    0, 6.9345, 11.985, 12.6, 14.707, 15.834, 16.64, 8.45, 8.85,
  ],
};

const pending = beginPayoutPlan(
  createPayoutDraft(parseRunSpec(initial.request.body)),
);
if (!pending) throw new Error("The opening study requires a valid plan input.");
const original = finishPayoutPlan(pending.draft, pending.request, {
  plan: openingPlan,
});
if (original.planning.status !== "ready")
  throw new Error(
    original.planning.status === "failed"
      ? original.planning.message
      : "Expected the validated opening plan.",
  );

afterEach(() => vi.unstubAllGlobals());

function deferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

function renderExercise(onComplete?: (message: string) => void) {
  const controls = createRef<ExerciseControls>();
  render(
    <PlannedMixExercise
      original={original}
      controls={controls}
      {...(onComplete && { onComplete })}
    />,
  );

  const exercise = screen.getByRole("group", { name: "Try the 100×+ odds" });
  const group = within(exercise);
  const trigger = group.getByRole("button", { name: "Tune 100×+ draw odds" });
  const live = exercise.querySelector<HTMLElement>(
    '.tour-odds-readout[aria-live="polite"]',
  );
  if (!live) throw new Error("The polite projection readout is missing.");
  const readout = within(live);

  function expectProjection(odds: string, draws: string, candidateRtp: string) {
    expect(trigger).toHaveTextContent(odds);
    expect(group.getByText("Auto-balance on")).toBeVisible();
    expect(
      readout.getAllByRole("definition").map((value) => value.textContent),
    ).toEqual([draws, candidateRtp, "96.00%"]);
  }

  return { controls, group, trigger, live, readout, expectProjection };
}

it("explains the estimate and what each RTP counts within the exercise", () => {
  const { group, trigger, live, readout, expectProjection } = renderExercise();

  expect(trigger).toHaveAttribute("data-tour", "tune-100-plus-odds");
  const explanation = group.getByText(
    "Same payout counts, different draw odds.",
  );
  expect(explanation).toBeVisible();
  expect(live).not.toContainElement(explanation);
  expect(readout.getByText("100×+ draw estimate")).toBeVisible();
  expect(readout.getByText("Candidate RTP").closest("dt")).toHaveTextContent(
    "All draws",
  );
  expect(readout.getByText("Retained RTP").closest("dt")).toHaveTextContent(
    "100,000 kept results",
  );
  expectProjection("0.030%", "196,667", "72.92%");
});

it("completes only after a changed odds projection validates and the pointer is released", async () => {
  const user = userEvent.setup();
  const response = deferredResponse();
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockReturnValue(response.promise);
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("PointerEvent", MouseEvent);
  const complete = vi.fn();
  const { group, trigger, expectProjection } = renderExercise(complete);
  await user.click(trigger);
  const slider = group.getByRole("slider", { name: "100×+ draw odds" });
  fireEvent.pointerDown(slider, { button: 0 });
  fireEvent.change(slider, { target: { value: "31000" } });
  expectProjection("0.031%", "190,323", "73.07%");
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  await act(async () => {
    response.resolve(
      Response.json({ ...openingPlan, estimatedDraws: "190323" }),
    );
    await response.promise;
  });
  expect(complete).not.toHaveBeenCalled();
  fireEvent.pointerUp(slider);
  expect(complete).toHaveBeenCalledExactlyOnceWith(
    expect.stringMatching(
      /0\.030%.*0\.031%.*196,667.*190,323.*73\.07%.*96\.00%/,
    ),
  );
});

it("restores the odds if the pointer is cancelled before release", async () => {
  const user = userEvent.setup();
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("PointerEvent", MouseEvent);
  const complete = vi.fn();
  const { group, trigger, expectProjection } = renderExercise(complete);
  await user.click(trigger);
  const slider = group.getByRole("slider", { name: "100×+ draw odds" });
  fireEvent.pointerDown(slider, { button: 0 });
  fireEvent.change(slider, { target: { value: "31000" } });
  expectProjection("0.031%", "190,323", "73.07%");
  fireEvent.pointerCancel(slider);
  expectProjection("0.030%", "196,667", "72.92%");
  expect(complete).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it("ignores a replaced odds projection and a mismatched result for the latest keyboard adjustment", async () => {
  const user = userEvent.setup();
  const first = deferredResponse();
  const second = deferredResponse();
  const final = deferredResponse();
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
    .mockReturnValueOnce(final.promise);
  vi.stubGlobal("fetch", fetch);
  const complete = vi.fn();
  const { group, trigger } = renderExercise(complete);
  await user.click(trigger);
  const increase = group.getByRole("button", {
    name: "Increase 100×+ draw odds",
  });
  act(() => increase.focus());
  await user.keyboard(" ");
  await user.keyboard(" ");
  expect(fetch).toHaveBeenCalledTimes(2);

  await act(async () => {
    first.resolve(Response.json({ ...openingPlan, estimatedDraws: "190323" }));
    second.resolve(Response.json({ ...openingPlan, estimatedDraws: "190323" }));
    await Promise.all([first.promise, second.promise]);
  });
  expect(complete).not.toHaveBeenCalled();

  await user.click(
    group.getByRole("button", { name: "Decrease 100×+ draw odds" }),
  );
  await act(async () => {
    final.resolve(Response.json({ ...openingPlan, estimatedDraws: "190323" }));
    await final.promise;
  });
  expect(complete).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining("190,323"),
  );
});

it("balances the small odds change, restores it on undo and discards late plans", async () => {
  const user = userEvent.setup();
  const undoPlan = deferredResponse();
  const discardedPlan = deferredResponse();
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockReturnValueOnce(undoPlan.promise)
    .mockReturnValueOnce(discardedPlan.promise);
  vi.stubGlobal("fetch", fetch);
  const { controls, group, trigger, expectProjection } = renderExercise();
  expect(fetch).not.toHaveBeenCalled();

  await user.click(trigger);
  const slider = group.getByRole("slider", { name: "100×+ draw odds" });
  expect(slider).toHaveFocus();
  const increase = group.getByRole("button", {
    name: "Increase 100×+ draw odds",
  });
  await user.click(increase);
  expect(slider).toHaveAttribute("aria-valuetext", "0.031%");
  expectProjection("0.031%", "190,323", "73.07%");
  const adjustedSpec: RunSpec = {
    ...pending.request.spec,
    thresholds: [
      0.77599, 0.86999, 0.93099, 0.96899, 0.98599, 0.99499, 0.99859, 0.99969, 1,
    ],
  };
  const adjustedPlan = { ...openingPlan, estimatedDraws: "190323" };
  const firstRequest = fetch.mock.calls[0]?.[1];
  expect(fetch.mock.calls[0]?.[0]).toBe("/api/v1/plan");
  expect(firstRequest?.body).toBe(serializeRunSpec(adjustedSpec));

  await user.click(group.getByRole("button", { name: "Undo slider changes" }));
  expect(firstRequest?.signal?.aborted).toBe(true);
  expect(slider).toHaveFocus();
  expectProjection("0.030%", "196,667", "72.92%");

  await user.click(increase);
  const secondRequest = fetch.mock.calls[1]?.[1];
  expectProjection("0.031%", "190,323", "73.07%");
  act(() => controls.current?.discard());
  expect(secondRequest?.signal?.aborted).toBe(true);
  expect(slider).not.toBeInTheDocument();
  expectProjection("0.030%", "196,667", "72.92%");

  await act(async () => {
    undoPlan.resolve(Response.json(adjustedPlan));
    discardedPlan.resolve(Response.json(adjustedPlan));
    await Promise.all([undoPlan.promise, discardedPlan.promise]);
  });
  expectProjection("0.030%", "196,667", "72.92%");
  expect(trigger).toHaveAttribute("aria-expanded", "false");
});
