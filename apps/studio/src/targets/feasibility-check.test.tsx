import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { linesAuthoringJson } from "../studio-preview/lines-draft";
import { orchardLines } from "../studio-preview/lines-starter";
import { fraction } from "./allocation-fraction";
import { LinesFeasibility } from "./feasibility-check";
import { buildAllocationLedger } from "./lines-allocation";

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
