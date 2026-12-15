import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, expect, it, vi } from "vitest";
import study from "../../../../docs/solar-ridge/service/study.json";
import {
  beginPayoutPlan,
  createPayoutDraft,
  finishPayoutPlan,
} from "../targets/payout-draft";
import { parseRunSpec } from "../targets/service";
import { PlannedMixExercise } from "./PlannedMixExercise";
import type { ExerciseControls } from "./PlannedMixExercise";

const initial = study.find(({ name }) => name === "initial");
if (!initial) throw new Error("Missing Midnight Valley study fixture.");

const plan = {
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
if (!pending) throw new Error("Expected a Midnight Valley planning request.");
const original = finishPayoutPlan(pending.draft, pending.request, { plan });
if (original.planning.status !== "ready")
  throw new Error("The Midnight Valley fixture response failed validation.");

const editedPlan = { ...plan, estimatedDraws: "190323" };

function setup() {
  const controls = createRef<ExerciseControls>();
  const user = userEvent.setup();
  render(<PlannedMixExercise original={original} controls={controls} />);
  const exercise = screen.getByRole("group", { name: "Try the 100×+ odds" });
  const group = within(exercise);
  const trigger = group.getByRole("button", { name: "Tune 100×+ draw odds" });
  const readout = exercise.querySelector<HTMLElement>(".tour-odds-readout");
  if (!readout) throw new Error("Missing odds readout.");
  return { controls, group, readout, trigger, user };
}

function values(readout: HTMLElement) {
  return within(readout)
    .getAllByRole("definition")
    .map((definition) => definition.textContent);
}

afterEach(() => vi.unstubAllGlobals());

it("explains why changing odds can change estimated draws while keeping the same payout counts", () => {
  const { group, readout, trigger } = setup();
  const explanation = group.getByText(
    /higher odds for rare payouts can help us fill the same mix in fewer draws/i,
  );
  expect(explanation).toBeVisible();
  expect(readout).not.toContainElement(explanation);
  expect(readout).toHaveAttribute("aria-live", "polite");
  const readoutTerms = within(readout);
  expect(readoutTerms.getByText("Estimated draws")).toHaveTextContent(
    /estimated draws\s*to fill 100×\+/i,
  );
  expect(readoutTerms.getByText("Candidate RTP")).toHaveTextContent(
    /candidate RTP\s*all draws/i,
  );
  expect(readoutTerms.getByText("Retained RTP")).toHaveTextContent(
    /retained RTP\s*kept results/i,
  );
  expect(values(readout)).toEqual(["196,667", "72.92%", "96.00%"]);
  expect(trigger).toHaveAttribute("data-tour", "tune-100-plus-odds");
  expect(trigger).toHaveTextContent("0.030%");
  expect(group.getByText("Auto-balance on")).toBeVisible();
});

it("updates the estimate and candidate RTP as odds change and restores them on Undo", async () => {
  vi.stubGlobal("fetch", () => Promise.resolve(Response.json(editedPlan)));
  const { group, readout, trigger, user } = setup();
  trigger.focus();
  await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
  const slider = group.getByRole("slider", { name: "100×+ draw odds" });
  expect(slider).toHaveFocus();
  expect(slider).toHaveAttribute("aria-valuetext", "0.030%");

  await user.click(
    group.getByRole("button", { name: "Increase 100×+ draw odds" }),
  );
  expect(slider).toHaveAttribute("aria-valuetext", "0.031%");
  expect(trigger).toHaveTextContent("0.031%");
  expect(values(readout)).toEqual(["190,323", "73.07%", "96.00%"]);

  await user.click(group.getByRole("button", { name: "Undo slider changes" }));
  expect(slider).toHaveFocus();
  expect(slider).toHaveAttribute("aria-valuetext", "0.030%");
  expect(values(readout)).toEqual(["196,667", "72.92%", "96.00%"]);

  await user.keyboard("{Escape}");
  expect(slider).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});

it("restores the original odds when discarded and aborts an in-flight plan that responds late", async () => {
  let respond!: (response: Response) => void;
  const response = new Promise<Response>((resolve) => {
    respond = resolve;
  });
  const fetch = vi.fn((_path: string, request: RequestInit) => {
    expect(request.signal?.aborted).toBe(false);
    return response;
  });
  vi.stubGlobal("fetch", fetch);
  const { controls, group, readout, trigger, user } = setup();
  expect(fetch).not.toHaveBeenCalled();
  await user.click(trigger);
  const slider = group.getByRole("slider", { name: "100×+ draw odds" });
  fireEvent.change(slider, { target: { value: "40000" } });
  expect(within(readout).getByText("Estimated draws")).toHaveTextContent(
    /estimated draws\s*to fill <1×/i,
  );
  expect(values(readout)[0]).toBe("147,543");
  expect(fetch).toHaveBeenCalledOnce();
  const call = fetch.mock.calls[0];
  expect(call?.[0]).toBe("/api/v1/plan");
  expect(call?.[1].body).toContain("0.9996");
  const signal = call?.[1].signal;

  act(() => controls.current?.discard());
  expect(signal?.aborted).toBe(true);
  expect(slider).not.toBeInTheDocument();
  expect(trigger).toHaveTextContent("0.030%");
  expect(values(readout)).toEqual(["196,667", "72.92%", "96.00%"]);

  await act(async () => {
    respond(
      Response.json({ ...plan, estimatedDraws: "147543", limitingBucket: 1 }),
    );
    await response;
  });
  expect(trigger).toHaveTextContent("0.030%");
  expect(values(readout)).toEqual(["196,667", "72.92%", "96.00%"]);
  await user.click(trigger);
  expect(
    group.getByRole("slider", { name: "100×+ draw odds" }),
  ).toHaveAttribute("aria-valuetext", "0.030%");
});
