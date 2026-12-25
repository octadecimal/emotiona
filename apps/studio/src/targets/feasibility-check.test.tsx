import { Activity, useEffect } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { createStudioDraft } from "../model/draft";
import { decodeLinesDraft, type LinesDraft } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import { themePresets } from "../model/theme-kit";
import { defaultAnteBetMode } from "../model/wager-modes";
import { fraction } from "../round-contract/allocation-fraction";
import { LinesFeasibility } from "./feasibility-check";
import { FeasibilityChip } from "./feasibility-chip";
import {
  abortFeasibilityCheck,
  runFeasibilityCheck,
} from "./feasibility-state";

const makeDraft = (value: unknown = orchardLines) =>
  createStudioDraft(decodeLinesDraft(value), decodeLinesDraft, "base");
type Draft = ReturnType<typeof makeDraft>;

const editPay = (draft: Draft, multiplier = "5") =>
  act(() =>
    draft.edit("Edit pay", (value) => ({
      ...value,
      awards: value.awards.map((award) => ({ ...award, multiplier })),
    })),
  );
const roundTarget = {
  label: "Entry chance",
  constraints: [
    { metric: "visits", relation: ">=", value: fraction(1n, 150n) },
  ],
} as const;
const addRoundTarget = (draft: Draft) =>
  act(() =>
    draft.edit("Add round target", (value) => ({
      ...value,
      targets: { ...value.targets, roundTargets: [roundTarget] },
    })),
  );
const editTheme = (draft: Draft) =>
  act(() =>
    draft.edit("Theme", (value) => ({
      ...value,
      themeKit: themePresets["obsidian-gold"],
    })),
  );
const undo = (draft: Draft) => act(() => draft.undo());
const redo = (draft: Draft) => act(() => draft.redo());

const conflict = { code: "impossible-payout", payout: "1000000" };
const secondConflict = {
  code: "empty-range",
  lower: "5000000",
  upper: "10000000",
};
const evidence = {
  code: "range-needs-evidence",
  lower: "2000000",
  upper: "5000000",
  status: "unsearched",
};
const rtpEvidence = {
  code: "rtp-needs-evidence",
  minimum: { numerator: "1", denominator: "2" },
  maximum: { numerator: "3", denominator: "4" },
  status: "unsearched",
};
const gap = {
  scope: "exact",
  lower: "0",
  upper: "0",
  requiredSeeds: 40,
  replayedSeeds: 0,
  status: "unsearched",
};

function report({
  method = "enumerated",
  blockers = [] as unknown[],
  coverageGaps = [] as unknown[],
} = {}) {
  return Response.json({
    support: { method },
    planHash: blockers.length ? null : "a".repeat(64),
    assessment: {
      blockers,
      coverageGaps,
      export:
        blockers.length || coverageGaps.length
          ? "blocked"
          : "requires-pool-verification",
    },
  });
}

function deferred() {
  let resolve: (response: Response) => void = () => undefined;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const respond = (response: () => Response) =>
  vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(() => Promise.resolve(response()));

function Panel({ draft }: { draft: Draft }) {
  // LiveMix aborts a running check when the stage is hidden.
  useEffect(() => () => abortFeasibilityCheck(draft), [draft]);
  return <LinesFeasibility draft={draft} />;
}

function show(draft: Draft) {
  return render(
    <>
      <div data-testid="chip">
        <FeasibilityChip draft={draft} />
      </div>
      <Panel draft={draft} />
    </>,
  );
}

const panel = (name = "Feasibility") =>
  within(screen.getByRole("region", { name }));
const button = (name = "Check feasibility") =>
  screen.getByRole("button", { name });
const chip = () => screen.getByTestId("chip");
const sentence = () => screen.getByRole("status");
const rows = () =>
  [...document.querySelectorAll(".studio-feasibility-row")].map((row) => ({
    status: row.querySelector(".ui-status")?.getAttribute("data-status"),
    text: row.textContent,
  }));
const panelIcon = () =>
  document.querySelector(".studio-feasibility-say > *:first-child");
const chipIcon = () =>
  chip().querySelector("[data-icon]")?.getAttribute("data-icon");
const settle = () => act(() => Promise.resolve().then(() => undefined));
async function check(name?: string) {
  fireEvent.click(button(name));
  for (let i = 0; i < 5; i += 1) await settle();
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test("starts unchecked and checks only when asked", () => {
  const fetch = respond(() => report());
  show(makeDraft());
  expect(chip()).toHaveTextContent("Feasibility not checked");
  expect(chipIcon()).toBe("skipped");
  expect(sentence()).toHaveTextContent(
    "See whether this game can pay this mix before you search.",
  );
  expect(panel().queryByRole("button", { name: /Details/u })).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

test("shows a running check, sends one request for two clicks and keeps focus", async () => {
  const request = deferred();
  const fetch = vi.spyOn(globalThis, "fetch").mockReturnValue(request.promise);
  show(makeDraft());
  button().focus();
  fireEvent.click(button());
  fireEvent.click(button());
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(button()).toHaveAttribute("aria-disabled", "true");
  expect(button()).toHaveFocus();
  expect(chip()).toHaveTextContent("Checking feasibility…");
  expect(sentence()).toHaveTextContent(
    "Checking the current game and targets…",
  );
  await act(async () => {
    request.resolve(report());
    await request.promise;
  });
  expect(button()).not.toHaveAttribute("aria-disabled", "true");
});

test("shows a mocked passed report with its rows closed", async () => {
  respond(() => report());
  show(makeDraft());
  await check();
  expect(chip()).toHaveTextContent(/^Feasible$/u);
  expect(chipIcon()).toBe("passed");
  expect(sentence()).toHaveTextContent("This game can pay this mix.");
  const details = button("Details");
  expect(details).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(details);
  expect(details).toHaveAttribute("aria-expanded", "true");
  expect(
    document.getElementById(details.getAttribute("aria-controls") ?? ""),
  ).toBeVisible();
  expect(rows()).toEqual([
    {
      status: "passed",
      text: "Payout supportChecked all reel-stop combinations.",
    },
    {
      status: "passed",
      text: "AllocationExact allocation ready for discovery.",
    },
    { status: "passed", text: "Seed coverageNo seeds are missing." },
  ]);
  expect(
    screen.getByText(
      "A feasible plan can still run out of seeds or fail verification.",
    ),
  ).toBeVisible();
});

test("keeps the tick for coverage gaps and turns it amber when a search ran out", async () => {
  let gaps: unknown[] = [gap];
  respond(() => report({ coverageGaps: gaps }));
  const draft = makeDraft();
  show(draft);
  await check();
  expect(chip()).toHaveTextContent("Feasible, needs seeds");
  expect(chipIcon()).toBe("passed");
  expect(sentence()).toHaveTextContent(
    "This game can pay this mix. Generate still has to find the minimum seeds.",
  );
  fireEvent.click(button("Details"));
  expect(rows()[2]?.status).toBe("skipped");
  expect(rows()[2]?.text).toContain(
    "Not searched yet. Generate looks for these seeds, and Export waits for them.",
  );
  expect(rows()[2]?.text).toContain(
    "0× has 0 of 40 required seeds. More discovery is needed.",
  );

  gaps = [{ ...gap, status: "exhausted" }];
  await check();
  expect(chipIcon()).toBe("attention");
  expect(panelIcon()).toHaveAttribute("data-status", "attention");
  expect(rows()[2]?.status).toBe("attention");
  expect(rows()[2]?.text).toContain(
    "A search ended before it found these seeds.",
  );
  expect(rows()[2]?.text).toContain("Search budget exhausted.");
});

test("calls bounded support and evidence-only blockers an estimate", async () => {
  let next = () => report({ method: "bounded", coverageGaps: [gap] });
  respond(() => next());
  show(makeDraft());
  await check();
  expect(chip()).toHaveTextContent("Feasibility estimated");
  expect(chipIcon()).toBe("skipped");
  expect(sentence()).toHaveTextContent(
    "Estimated only. No conflict found, but Generate has to prove some payouts.",
  );
  fireEvent.click(button("Details"));
  expect(rows()[0]).toEqual({
    status: "skipped",
    text: "Payout supportUsed payout bounds. Some returns still need discovery.",
  });
  expect(rows()[1]?.status).toBe("passed");

  next = () => report({ blockers: [evidence, rtpEvidence] });
  await check();
  expect(chip()).toHaveTextContent("Feasibility estimated");
  expect(rows()[1]?.status).toBe("skipped");
  expect(rows()[1]?.text).toContain("Some ranges have no proven payouts yet.");
  expect(rows()[1]?.text).toContain("2× to 5× needs proven remainder payouts.");
  expect(rows()[2]).toEqual({
    status: "skipped",
    text: "Seed coverageNot checked. The allocation has to pass first.",
  });
});

test("keeps the dash for an exhausted estimate and turns only its row amber", async () => {
  respond(() =>
    report({
      method: "seeded",
      coverageGaps: [{ ...gap, status: "exhausted" }],
    }),
  );
  show(makeDraft());
  await check();
  expect(chipIcon()).toBe("skipped");
  expect(panelIcon()).toHaveAttribute("data-status", "skipped");
  fireEvent.click(button("Details"));
  expect(rows()[2]?.status).toBe("attention");
});

test("blocks on conflicts alone, opens by itself and leaves evidence out of the count", async () => {
  let next = () => report({ blockers: [conflict] });
  respond(() => next());
  show(makeDraft());
  await check();
  expect(chip()).toHaveTextContent("Not feasible");
  expect(chipIcon()).toBe("failed");
  expect(sentence()).toHaveTextContent(
    "Generate can’t start until you fix 1 conflict.",
  );
  expect(button("Details")).toHaveAttribute("aria-expanded", "true");

  next = () =>
    report({
      method: "bounded",
      blockers: [conflict, evidence, secondConflict],
      coverageGaps: [gap],
    });
  await check();
  expect(sentence()).toHaveTextContent(
    "Generate can’t start until you fix 2 conflicts.",
  );
  expect(rows()[1]?.status).toBe("failed");
  expect(rows()[1]?.text).toContain("2 conflicts");
  expect(rows()[1]?.text).toContain("1× is impossible");
  expect(rows()[1]?.text).not.toContain("proven remainder");
  expect(rows()[2]?.text).toBe(
    "Seed coverageNot checked. The allocation has to pass first.",
  );
  expect(
    screen.queryByText(
      "A feasible plan can still run out of seeds or fail verification.",
    ),
  ).toBeNull();
});

test("keeps Details as the designer left it", async () => {
  respond(() => report());
  show(makeDraft());
  await check();
  fireEvent.click(button("Details"));
  await check();
  expect(button("Details")).toHaveAttribute("aria-expanded", "true");
});

test("uses payout words with round targets", async () => {
  respond(() => report({ coverageGaps: [gap] }));
  const draft = makeDraft();
  show(draft);
  await check();
  addRoundTarget(draft);
  expect(chip()).toHaveTextContent("Payouts need seeds");
  expect(button("Check payout feasibility")).toBeVisible();
  expect(panel("Payout feasibility").getByText(/Round check/u)).toBeVisible();
  fireEvent.click(button("Details"));
  expect(rows()[1]?.text).toBe(
    "AllocationExact payout allocation ready for payout-only discovery.",
  );
  respond(() => report());
  await check("Check payout feasibility");
  expect(chip()).toHaveTextContent("Payouts feasible");
});

test.each([
  [
    "503",
    () => new Response("", { status: 503 }),
    "The server is busy with other runs. Wait a moment, then try again.",
  ],
  [
    "another failure",
    () => new Response("", { status: 500 }),
    "Studio could not check feasibility. Try again.",
  ],
  [
    "an invalid report",
    () => Response.json({ support: { method: "guessed" } }),
    "Studio received an invalid feasibility report.",
  ],
])("reports %s as unavailable without retrying", async (_, response, text) => {
  const fetch = respond(response);
  show(makeDraft());
  await check();
  expect(chip()).toHaveTextContent("Feasibility unavailable");
  expect(chipIcon()).toBe("attention");
  expect(sentence()).toHaveTextContent(text);
  expect(panel().queryByRole("button", { name: /Details/u })).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("gives up after 15 seconds", async () => {
  vi.useFakeTimers();
  const request = deferred();
  const fetch = vi.spyOn(globalThis, "fetch").mockReturnValue(request.promise);
  show(makeDraft());
  fireEvent.click(button());
  act(() => {
    vi.advanceTimersByTime(14_999);
  });
  expect(chip()).toHaveTextContent("Checking feasibility…");
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(sentence()).toHaveTextContent(
    "The check took longer than 15 seconds. Try again.",
  );
  expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  await act(async () => {
    request.resolve(report());
    await request.promise;
  });
  expect(chip()).toHaveTextContent("Feasibility unavailable");
});

test("shows a result again when undo or redo returns to the checked input", async () => {
  respond(() => report());
  const draft = makeDraft();
  show(draft);
  await check();
  editPay(draft);
  expect(chip()).toHaveTextContent("Feasibility out of date");
  expect(sentence()).toHaveTextContent(
    "The game or mix changed after the last check.",
  );
  expect(chipIcon()).toBe("attention");
  expect(rows()).toEqual([]);
  expect(panel().queryByRole("button", { name: /Details/u })).toBeNull();
  undo(draft);
  expect(chip()).toHaveTextContent(/^Feasible$/u);
  redo(draft);
  expect(chip()).toHaveTextContent("Feasibility out of date");
});

test("aborts on a changed body, drops the late answer and does not revive it", async () => {
  const request = deferred();
  const fetch = vi.spyOn(globalThis, "fetch").mockReturnValue(request.promise);
  const draft = makeDraft();
  show(draft);
  fireEvent.click(button());
  editPay(draft);
  expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(chip()).toHaveTextContent("Feasibility not checked");
  await act(async () => {
    request.resolve(report({ blockers: [conflict] }));
    await request.promise;
  });
  expect(chip()).toHaveTextContent("Feasibility not checked");
  undo(draft);
  expect(chip()).toHaveTextContent("Feasibility not checked");
});

test("shows the last result when undo aborts a newer check", async () => {
  respond(() => report());
  const draft = makeDraft();
  show(draft);
  await check();
  editPay(draft);
  vi.spyOn(globalThis, "fetch").mockReturnValue(deferred().promise);
  fireEvent.click(button());
  undo(draft);
  expect(chip()).toHaveTextContent(/^Feasible$/u);
});

test("clears a failure on the next changed body, for good", async () => {
  respond(() => new Response("", { status: 503 }));
  const draft = makeDraft();
  show(draft);
  await check();
  editPay(draft);
  expect(chip()).toHaveTextContent("Feasibility not checked");
  undo(draft);
  expect(chip()).toHaveTextContent("Feasibility not checked");
});

test.each([
  ["a round target", addRoundTarget],
  ["a theme", editTheme],
])(
  "keeps a result, a running check and a failure through %s edit",
  async (_, edit) => {
    const draft = makeDraft();
    const fetch = respond(() => report());
    show(draft);
    await check();
    edit(draft);
    expect(chip()).toHaveTextContent(/^(Feasible|Payouts feasible)$/u);
    undo(draft);

    const request = deferred();
    fetch.mockReturnValue(request.promise);
    fireEvent.click(button());
    edit(draft);
    expect(fetch.mock.lastCall?.[1]?.signal?.aborted).toBe(false);
    expect(chip()).toHaveTextContent("Checking feasibility…");
    await act(async () => {
      request.resolve(new Response("", { status: 503 }));
      await request.promise;
    });
    expect(chip()).toHaveTextContent("Feasibility unavailable");
    undo(draft);
    expect(chip()).toHaveTextContent("Feasibility unavailable");
  },
);

test.each([
  ["Undo", (draft: Draft) => undo(draft)],
  [
    "a wager mode switch",
    (draft: Draft) =>
      act(() =>
        draft.edit("Switch wager mode", (value: LinesDraft) => ({
          ...value,
          activeWagerModeId: defaultAnteBetMode().id,
        })),
      ),
  ],
])(
  "aborts a check and clears a failure on %s with the panel unmounted",
  async (_, change) => {
    const draft = makeDraft({
      ...orchardLines,
      wagerModes: [defaultAnteBetMode()],
    });
    editPay(draft);
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockReturnValue(deferred().promise);
    act(() => runFeasibilityCheck(draft));
    change(draft);
    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);

    const failing = makeDraft({
      ...orchardLines,
      wagerModes: [defaultAnteBetMode()],
    });
    editPay(failing);
    fetch.mockResolvedValue(new Response("", { status: 503 }));
    act(() => runFeasibilityCheck(failing));
    for (let i = 0; i < 5; i += 1) await settle();
    change(failing);
    show(failing);
    expect(chip()).toHaveTextContent("Feasibility not checked");
  },
);

test("aborts a running check on leaving and keeps the last result", async () => {
  respond(() => report());
  const draft = makeDraft();
  const view = (visible: boolean) => (
    <Activity mode={visible ? "visible" : "hidden"}>
      <div data-testid="chip">
        <FeasibilityChip draft={draft} />
      </div>
      <Panel draft={draft} />
    </Activity>
  );
  const shown = render(view(true));
  await check();
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockReturnValue(deferred().promise);
  fireEvent.click(button());
  shown.rerender(view(false));
  expect(fetch.mock.lastCall?.[1]?.signal?.aborted).toBe(true);
  shown.rerender(view(true));
  expect(chip()).toHaveTextContent(/^Feasible$/u);
  expect(button()).not.toHaveAttribute("aria-disabled", "true");
});

test("never shows one game's result for another", async () => {
  respond(() => report());
  show(makeDraft());
  await check();
  cleanup();
  show(makeDraft());
  expect(chip()).toHaveTextContent("Feasibility not checked");
});
