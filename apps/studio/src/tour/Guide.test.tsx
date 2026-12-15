import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Guide } from "./Guide";
import type { TourAttempt, TourScene } from "./scene";

const goal = {
  view: "",
  title: "Read the goal",
  text: "Fill the pool.",
  next: "See the exercise",
};
const exercise = {
  view: "",
  title: "Try the exercise",
  text: "Make the change.",
  next: "Read the result",
  exercise: true,
};
const sections = [
  {
    id: "what-is-emotiona",
    label: "What is Emotiona?",
    cards: [{ ...goal, id: "welcome", targets: ["#target"] }],
  },
  {
    id: "fixed-payouts",
    label: "Fixed Payouts",
    cards: [
      {
        ...goal,
        id: "example",
        targets: ["#target", "#target", "#target"],
        details: [
          goal,
          exercise,
          { ...goal, title: "Read the result", next: "Finish" },
        ],
      },
    ],
  },
] as const;

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
});
afterEach(() => vi.unstubAllGlobals());

it("starts at the requested section and counts individual prompts", async () => {
  const root = document.createElement("div");
  root.id = "sample";
  root.innerHTML = '<div id="target">Evidence</div>';
  document.body.append(root);
  try {
    render(
      <Guide
        launch="fixed-payouts"
        sections={sections}
        scene={{ root: () => root, prepare: async () => {}, exit: () => {} }}
        onSkip={() => {}}
        onFinish={() => {}}
      />,
    );
    const card = await screen.findByRole("alertdialog", {
      name: "Read the goal",
    });
    expect(
      within(card).getByText("Section 2 of 2 · Fixed Payouts"),
    ).toBeVisible();
    expect(within(card).getByText("1 of 3")).toBeVisible();
    expect(within(card).queryByRole("button", { name: "Back" })).toBeNull();
    const user = userEvent.setup();
    await user.click(
      within(card).getByRole("button", { name: "See the exercise" }),
    );
    expect(await screen.findByText("2 of 3")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Skip this exercise" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Read the result" }),
    ).toBeNull();
  } finally {
    root.remove();
  }
});

it("ignores late and duplicate outcomes and clears dependent examples when trying again", async () => {
  const root = document.createElement("div");
  const target = document.createElement("div");
  target.id = "target";
  root.append(target);
  document.body.append(root);
  const user = userEvent.setup();
  const visits: TourAttempt[] = [];
  const historySections = [
    {
      id: "fixed-payouts",
      label: "Fixed Payouts",
      cards: [
        {
          ...goal,
          id: "example",
          targets: ["#target", "#target", "#target", "#target"],
          details: [
            goal,
            exercise,
            { ...exercise, title: "Try another exercise" },
            { ...goal, title: "Read both results" },
          ],
        },
      ],
    },
  ] as const;
  const skip = vi.fn<NonNullable<TourScene["skip"]>>(() =>
    Promise.resolve("A sample result."),
  );
  const prepare = vi.fn(async () => {});
  const action = (name: string) => screen.getByRole("button", { name });
  const visible = (name: string) => screen.findByRole("alertdialog", { name });
  function latest() {
    const attempt = visits.at(-1);
    if (!attempt) throw new Error("Start the exercise before resolving it.");
    return attempt;
  }

  try {
    render(
      <Guide
        launch="fixed-payouts"
        sections={historySections}
        scene={{
          root: () => root,
          prepare,
          skip,
          exit: () => {},
        }}
        extra={(_id, index, attempt) =>
          index > 0 && index < 3 && !attempt.outcome ? (
            <button
              type="button"
              data-tour-focus
              onClick={() => visits.push(attempt)}
            >
              Do the task
            </button>
          ) : null
        }
        onSkip={() => {}}
        onFinish={() => {}}
      />,
      { reactStrictMode: true },
    );

    await visible("Read the goal");
    await user.click(action("See the exercise"));
    await visible("Try the exercise");
    expect(action("Do the task")).toHaveFocus();
    await user.click(action("Do the task"));
    const abandoned = latest();
    await user.click(action("Back"));
    await visible("Read the goal");
    expect(abandoned.signal.aborted).toBe(true);
    act(() => abandoned.complete("A response from the abandoned attempt."));
    expect(
      screen.queryByText("A response from the abandoned attempt."),
    ).toBeNull();

    await user.click(action("See the exercise"));
    await visible("Try the exercise");
    await user.click(action("Do the task"));
    const accepted = latest();
    expect(accepted.signal).not.toBe(abandoned.signal);
    act(() => {
      accepted.complete("A result from the first exercise.");
      accepted.complete("Duplicate result.");
    });
    const second = await visible("Try another exercise");
    expect(
      within(second).getByText("A result from the first exercise."),
    ).toBeVisible();
    expect(screen.queryByText("Duplicate result.")).toBeNull();
    expect(accepted.signal.aborted).toBe(true);
    await user.click(action("Do the task"));
    const skipped = latest();
    await user.click(action("Skip this exercise"));
    const reading = await visible("Read both results");
    expect(within(reading).getByText("A sample result.")).toHaveTextContent(
      "Example. A sample result.",
    );
    expect(skipped.signal.aborted).toBe(true);
    expect(skip).toHaveBeenCalledExactlyOnceWith(
      "example",
      2,
      expect.any(AbortSignal),
    );
    expect(skip.mock.calls[0]?.[2]).not.toBe(skipped.signal);

    await user.click(action("Back"));
    const revisited = await visible("Try another exercise");
    expect(within(revisited).getByText("A sample result.")).toHaveTextContent(
      "Example. A sample result.",
    );
    expect(action("Next")).toHaveFocus();
    expect(action("Try again")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Do the task" })).toBeNull();
    await user.click(action("Next"));
    await visible("Read both results");
    await user.click(action("Back"));
    await visible("Try another exercise");
    await user.click(action("Back"));
    await visible("Try the exercise");
    await user.click(action("Try again"));
    await visible("Try the exercise");
    expect(prepare).toHaveBeenLastCalledWith(
      "example",
      1,
      expect.any(AbortSignal),
      true,
      undefined,
    );
    await user.click(action("Do the task"));
    act(() => {
      accepted.complete("A response from before Try again.");
      latest().complete("A result from the new attempt.");
    });
    const reset = await visible("Try another exercise");
    expect(
      within(reset).getByText("A result from the new attempt."),
    ).toBeVisible();
    expect(within(reset).queryByText("A sample result.")).toBeNull();
    expect(screen.queryByText("A response from before Try again.")).toBeNull();
    expect(action("Do the task")).toHaveFocus();
    expect(action("Skip this exercise")).toBeVisible();
  } finally {
    root.remove();
  }
});
