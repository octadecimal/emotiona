import { Activity } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { linesAuthoringJson } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import { fraction } from "../round-contract/allocation-fraction";
import { LinesFeasibility } from "./feasibility-check";
import { buildAllocationLedger } from "../model/lines-allocation";

const plan = buildAllocationLedger({
  cap: 7_000_000n,
  zero: { share: { kind: "locked", value: fraction(7n, 10n) } },
  ranges: [
    {
      lower: 1n,
      upper: 7_000_000n,
      share: { kind: "locked", value: fraction(3n, 10n) },
      exacts: [],
      remainder: { share: { kind: "flexible", value: fraction(1n) } },
    },
  ],
});
const authoring = linesAuthoringJson(orchardLines);
const changed = linesAuthoringJson({
  ...orchardLines,
  awards: orchardLines.awards.map((award) => ({ ...award, multiplier: "5" })),
});
const rejection = () =>
  Response.json({
    support: { method: "enumerated", combinations: "72" },
    planHash: null,
    assessment: {
      blockers: [
        {
          code: "rtp-outside-bounds",
          requested: { numerator: "24", denominator: "25" },
          minimum: { numerator: "3", denominator: "2" },
          maximum: { numerator: "21", denominator: "10" },
        },
      ],
      coverageGaps: [],
      export: "blocked",
      allocation: null,
    },
  });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("clears diagnostics after a pay change and ignores an earlier check", async () => {
  let finish: (response: Response) => void = () => {
    throw new Error("The request did not start.");
  };
  const inFlight = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementationOnce(() => Promise.resolve(rejection()))
    .mockImplementationOnce(() => inFlight);
  const view = render(<LinesFeasibility authoring={authoring} ledger={plan} />);
  const button = () =>
    screen.getByRole("button", { name: "Check feasibility" });
  fireEvent.click(button());
  const diagnostic = "This mix allows 150% to 210% RTP.";
  await screen.findByText(new RegExp(diagnostic, "u"));
  fireEvent.click(button());
  expect(button()).toBeDisabled();

  view.rerender(<LinesFeasibility authoring={changed} ledger={plan} />);
  expect(button()).toBeEnabled();
  const [, request] = fetch.mock.calls[1] ?? [];
  expect(request?.signal?.aborted).toBe(true);
  await act(async () => {
    finish(rejection());
    await inFlight;
  });
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
});

test("labels remainder and whole-range gaps even when their bounds match", async () => {
  const rangeGap = {
    lower: "2000000",
    upper: "7000000",
    requiredSeeds: 2,
    replayedSeeds: 0,
  };
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({
      support: { method: "bounded" },
      planHash: "a".repeat(64),
      assessment: {
        blockers: [],
        coverageGaps: [
          { ...rangeGap, scope: "remainder", status: "unsearched" },
          { ...rangeGap, scope: "whole-range", status: "exhausted" },
        ],
        export: "blocked",
      },
    }),
  );
  render(<LinesFeasibility authoring={authoring} ledger={plan} />);
  fireEvent.click(screen.getByRole("button", { name: "Check feasibility" }));
  expect(
    await screen.findByText(/Remainder of 2× to 7×.*More discovery is needed/u),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/Whole range 2× to 7×.*Search budget exhausted/u),
  ).toBeInTheDocument();
});

test("can retry after hiding Targets cancels a pending check", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementationOnce(() => new Promise<Response>(() => {}))
    .mockResolvedValueOnce(rejection());
  const panel = (visible: boolean) => (
    <Activity mode={visible ? "visible" : "hidden"}>
      <LinesFeasibility authoring={authoring} ledger={plan} />
    </Activity>
  );
  const view = render(panel(true));
  const button = () =>
    screen.getByRole("button", { name: "Check feasibility" });
  fireEvent.click(button());
  expect(button()).toBeDisabled();
  view.rerender(panel(false));
  expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  view.rerender(panel(true));
  expect(button()).toBeEnabled();
  fireEvent.click(button());
  expect(
    await screen.findByText(/This mix allows 150% to 210% RTP/u),
  ).toBeVisible();
});
