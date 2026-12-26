import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import {
  openStandIn,
  standInGame,
  standInRound,
  type StandIn,
} from "mechanaria-studio-editing/stand-in";
import { afterEach, describe, expect, it } from "vitest";
import { RoundView } from "./index.ts";

afterEach(cleanup);

const [started, completed] = standInRound.answer.round.events;
if (!started || !completed) throw new Error("The sample has two events.");
const award = (sequence: number) => ({
  ...started,
  sequence,
  payload: {
    kind: "award-applied",
    id: `${sequence}`,
    requested: "0",
  } as const,
});
/** Its two awards are claimed, so the player is at step 0, 3 or 4. */
const claimedRound = {
  ...standInRound,
  id: "claimed",
  title: "Claimed awards",
  answer: {
    ...standInRound.answer,
    round: {
      ...standInRound.answer.round,
      events: [started, award(1), award(2), { ...completed, sequence: 3 }],
    },
  },
};

const claiming = {
  ...standInGame,
  frontend: {
    ...standInGame.frontend,
    orchestrations: {
      ...standInGame.frontend.orchestrations,
      pay: {
        title: "Show wins",
        on: { round: "round-started", claims: ["award-applied"] },
        do: [{ block: "wait-for-time", ms: 1 }],
      },
    },
  },
};

async function open(
  options: Parameters<typeof openStandIn>[0] = {},
): Promise<StandIn> {
  const standIn = await openStandIn({ document: claiming, ...options });
  standIn.preview.set({ round: claimedRound.id, steps: 4 });
  const studio = {
    ...standIn.studio,
    rounds: [claimedRound, standInRound],
  };
  render(<RoundView studio={studio} />);
  return standIn;
}

const jumps = ({ preview }: StandIn) =>
  preview.calls.flatMap((call) => (call.asked === "jumpTo" ? [call.step] : []));
const at = ({ preview }: StandIn, step: number) =>
  act(() => preview.set({ step }));
const frame = () =>
  act(() => new Promise((done) => requestAnimationFrame(() => done(null))));
const scrubber = () =>
  screen.getByRole<HTMLInputElement>("slider", {
    name: "Scrub through the recorded round",
  });
const button = (name: string | RegExp) => screen.getByRole("button", { name });

describe("the round view", () => {
  it("has a start mark and a mark for each event, with the mode of each", async () => {
    const standIn = await open();
    const marks = screen
      .getByRole("group", { name: "Events of the round" })
      .querySelectorAll("button");
    expect([...marks].map((mark) => mark.getAttribute("aria-label"))).toEqual([
      "Step 0, start",
      "Step 1, begin: round started, Base game",
      "Step 2, award: award applied, Base game",
      "Step 3, award: award applied, Base game",
      "Step 4, end: round completed, Base game",
    ]);
    await userEvent.click(button(/^Step 3,/));
    expect(jumps(standIn)).toEqual([3]);
  });

  it("follows the preview, not what was asked for", async () => {
    const standIn = await open();
    await userEvent.click(button(/^Step 2,/));
    expect(scrubber().value).toBe("0");
    at(standIn, 3);
    expect(scrubber().value).toBe("3");
    expect(button(/^Step 3,/).getAttribute("aria-current")).toBe("step");
    expect(scrubber().getAttribute("aria-valuetext")).toBe(
      "Step 3 of 4, Base game, award applied",
    );
  });

  it("moves by button over the claimed events", async () => {
    const standIn = await open();
    at(standIn, 3);
    await userEvent.click(button("Previous event"));
    await userEvent.click(button("Next event"));
    expect(jumps(standIn)).toEqual([0, 4]);
    at(standIn, 0);
    await userEvent.click(button("Next event"));
    expect(jumps(standIn)).toEqual([0, 4, 3]);
    expect(button("Previous event").getAttribute("aria-disabled")).toBe("true");
    await userEvent.click(button("Previous event"));
    expect(jumps(standIn)).toHaveLength(3);
  });

  it("moves by key over the claimed events", async () => {
    const standIn = await open();
    at(standIn, 3);
    for (const [key, step] of [
      ["ArrowLeft", 0],
      ["ArrowDown", 0],
      ["PageDown", 0],
      ["ArrowRight", 4],
      ["ArrowUp", 4],
      ["PageUp", 4],
      ["Home", 0],
      ["End", 4],
    ] as const) {
      fireEvent.keyDown(scrubber(), { key });
      expect(jumps(standIn).at(-1), key).toBe(step);
    }
    expect(jumps(standIn)).toHaveLength(8);
  });

  it("asks once a frame for the newest step of a drag", async () => {
    const standIn = await open();
    for (const value of ["1", "2", "3", "4"]) {
      fireEvent.change(scrubber(), { target: { value } });
    }
    expect(jumps(standIn)).toEqual([]);
    expect(scrubber().value).toBe("4");
    await frame();
    expect(jumps(standIn)).toEqual([4]);
    // The preview has not moved, so the scrubber is where the preview is.
    expect(scrubber().value).toBe("0");
  });

  it("gives up a drag that another move overtakes", async () => {
    const standIn = await open();
    fireEvent.change(scrubber(), { target: { value: "4" } });
    fireEvent.click(button(/^Step 1,/));
    await frame();
    expect(jumps(standIn)).toEqual([1]);
  });

  it("says what a step recorded, and who claims or answers it", async () => {
    const standIn = await open();
    const step = () => screen.getByText(/^Step \d of 4$/).parentElement;
    expect(step()?.textContent).toContain("Nothing has been shown yet.");
    at(standIn, 1);
    expect(step()?.textContent).toContain("round started");
    expect(step()?.textContent).toContain("runs");
    await userEvent.click(button("Show wins"));
    expect(standIn.studio.selection.read().opened?.kind).toBe("orchestration");
    at(standIn, 3);
    expect(step()?.textContent).toContain("claimed by");
  });

  it("shows an orchestration that no view can show without a button", async () => {
    const standIn = await open({ canOpen: () => false });
    at(standIn, 1);
    expect(screen.queryByRole("button", { name: "Show wins" })).toBeNull();
    expect(screen.getByText("Show wins")).toBeTruthy();
  });

  it("shows settled beside shown, with a missing value as missing", async () => {
    const standIn = await open();
    act(() =>
      standIn.preview.set({
        values: {
          win: { settled: "300", shown: "100" },
          bet: { settled: "100", shown: null },
        },
      }),
    );
    const cells = (row: string) =>
      [
        ...(screen.getByRole("rowheader", { name: row }).parentElement
          ?.children ?? []),
      ]
        .slice(1)
        .map((cell) => cell.textContent);
    expect(cells("Settled")).toEqual(["$3.00", "$1.00"]);
    expect(cells("Shown")).toEqual(["$1.00, behind settled", "—missing"]);
    expect(screen.queryByText(/The round is over/)).toBeNull();
  });

  it("says that the round is over once every shown value equals the settled one", async () => {
    const standIn = await open();
    act(() =>
      standIn.preview.set({
        step: 4,
        lifecycle: "idle",
        values: { win: { settled: "300", shown: "300" } },
      }),
    );
    expect(screen.getByText(/The round is over/)).toBeTruthy();
  });

  it("shows the round that is picked", async () => {
    const standIn = await open();
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "Recorded round" }),
      standInRound.id,
    );
    expect(standIn.preview.calls.at(-1)).toMatchObject({
      asked: "showRound",
      round: { id: standInRound.id },
    });
  });

  it("says that play is blocked while the game has errors", async () => {
    const standIn = await openStandIn({
      document: {
        ...claiming,
        frontend: {
          ...claiming.frontend,
          orchestrations: { pay: claiming.frontend.orchestrations.pay },
        },
      },
    });
    standIn.preview.set({ round: standInRound.id });
    render(<RoundView studio={standIn.studio} />);
    expect(screen.getByText(/Play is blocked by \d+ error/)).toBeTruthy();
  });
});
