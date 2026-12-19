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
          {
            ...goal,
            title: "Read both results",
            next: "Start the next section",
          },
        ],
      },
    ],
  },
  {
    id: "symbols",
    label: "Symbols",
    cards: [
      {
        ...exercise,
        id: "recorded",
        targets: ["#target", "#target", "#target"],
        details: [
          { ...exercise, title: "Independent exercise" },
          { ...exercise, title: "Independent example" },
          { ...goal, title: "Read the independent results", next: "Finish" },
        ],
      },
    ],
  },
] as const;

function renderHistoryGuide(
  guideSections:
    | typeof historySections
    | readonly [(typeof historySections)[0]] = historySections,
) {
  const root = document.createElement("div");
  const target = document.createElement("div");
  target.id = "target";
  root.append(target);
  document.body.append(root);
  const user = userEvent.setup();
  const visits: TourAttempt[] = [];
  const skip = vi.fn<NonNullable<TourScene["skip"]>>((id) =>
    Promise.resolve(
      id === "example" ? "A sample result." : "An independent sample result.",
    ),
  );
  const prepare = vi.fn(async () => {});
  const action = (name: string) => screen.getByRole("button", { name });
  const visible = (name: string) => screen.findByRole("alertdialog", { name });
  function latest() {
    const attempt = visits.at(-1);
    if (!attempt) throw new Error("Start the exercise before resolving it.");
    return attempt;
  }

  render(
    <Guide
      launch="full"
      sections={guideSections}
      scene={{
        root: () => root,
        prepare,
        skip,
        exit: () => {},
      }}
      extra={(id, index, attempt) =>
        (id === "example" ? index === 1 || index === 2 : index < 2) &&
        !attempt.outcome ? (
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

  return {
    user,
    skip,
    prepare,
    action,
    visible,
    latest,
    cleanup: () => root.remove(),
  };
}

it("aborts abandoned attempts, ignores stale or duplicate completions, and isolates skip signals", async () => {
  const { user, skip, action, visible, latest, cleanup } = renderHistoryGuide([
    historySections[0],
  ]);
  try {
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
  } finally {
    cleanup();
  }
});

it("preserves recorded outcomes and focus across Back and Next navigation between sections", async () => {
  const { user, action, visible, latest, cleanup } = renderHistoryGuide();
  try {
    await visible("Read the goal");
    await user.click(action("See the exercise"));
    await visible("Try the exercise");
    await user.click(action("Do the task"));
    act(() => latest().complete("A result from the first exercise."));
    await visible("Try another exercise");
    await user.click(action("Skip this exercise"));
    await visible("Read both results");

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
    await user.click(action("Start the next section"));
    await visible("Independent exercise");
    await user.click(action("Do the task"));
    act(() => latest().complete("An independent learner result."));
    await visible("Independent example");
    await user.click(action("Skip this exercise"));
    await visible("Read the independent results");

    for (const title of [
      "Independent example",
      "Independent exercise",
      "Read both results",
    ]) {
      await user.click(action("Back"));
      await visible(title);
    }

    await user.click(action("Start the next section"));
    const independentExercise = await visible("Independent exercise");
    expect(
      within(independentExercise).getByText("An independent learner result."),
    ).toBeVisible();
    expect(action("Next")).toHaveFocus();
    await user.click(action("Next"));
    const independentExample = await visible("Independent example");
    expect(
      within(independentExample).getByText("An independent sample result."),
    ).toHaveTextContent("Example. An independent sample result.");
    expect(action("Next")).toHaveFocus();
  } finally {
    cleanup();
  }
});

it("resets dependent section outcomes on Try again without leaking prior completions or clearing other sections", async () => {
  const { user, prepare, action, visible, latest, cleanup } =
    renderHistoryGuide();
  try {
    await visible("Read the goal");
    await user.click(action("See the exercise"));
    await visible("Try the exercise");
    await user.click(action("Do the task"));
    const accepted = latest();
    act(() => accepted.complete("A result from the first exercise."));
    await visible("Try another exercise");
    await user.click(action("Skip this exercise"));
    await visible("Read both results");
    await user.click(action("Start the next section"));
    await visible("Independent exercise");
    await user.click(action("Do the task"));
    act(() => latest().complete("An independent learner result."));
    await visible("Independent example");
    await user.click(action("Skip this exercise"));
    await visible("Read the independent results");

    for (const title of [
      "Independent example",
      "Independent exercise",
      "Read both results",
      "Try another exercise",
      "Try the exercise",
    ]) {
      await user.click(action("Back"));
      await visible(title);
    }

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

    await user.click(action("Skip this exercise"));
    await visible("Read both results");
    await user.click(action("Start the next section"));
    const independentExercise = await visible("Independent exercise");
    expect(
      within(independentExercise).getByText("An independent learner result."),
    ).toBeVisible();
    expect(action("Next")).toHaveFocus();
    await user.click(action("Next"));
    const independentExample = await visible("Independent example");
    expect(
      within(independentExample).getByText("An independent sample result."),
    ).toHaveTextContent("Example. An independent sample result.");
    expect(action("Next")).toHaveFocus();
  } finally {
    cleanup();
  }
});

it("lets a learner retry, go back, or skip after an exercise action fails", async () => {
  const root = document.createElement("div");
  root.innerHTML = '<div id="target">Evidence</div>';
  document.body.append(root);
  const user = userEvent.setup();
  const attempts: TourAttempt[] = [];
  const skip = vi
    .fn<NonNullable<TourScene["skip"]>>()
    .mockRejectedValueOnce(new Error("The example failed to load."))
    .mockResolvedValueOnce("A validated example.");
  const onSkip = vi.fn();
  function button(name: string) {
    return screen.getByRole("button", { name });
  }
  function readPrompt(name: string) {
    return screen.findByRole("alertdialog", { name });
  }
  async function failExercise() {
    await user.click(button("Do the task"));
    const attempt = attempts.at(-1);
    if (!attempt) throw new Error("Start the exercise before failing it.");
    act(() => attempt.fail(new Error("The learner action failed.")));
    await readPrompt("Guided tour paused");
    expect(attempt.signal.aborted).toBe(true);
    expect(button("Retry step")).toHaveFocus();
    return attempt;
  }

  try {
    render(
      <Guide
        launch="fixed-payouts"
        sections={sections}
        scene={{
          root: () => root,
          prepare: async () => {},
          skip,
          exit: () => {},
        }}
        extra={(_id, index, attempt) =>
          index === 1 && !attempt.outcome ? (
            <button
              type="button"
              data-tour-focus
              onClick={() => attempts.push(attempt)}
            >
              Do the task
            </button>
          ) : null
        }
        onSkip={onSkip}
        onFinish={() => {}}
      />,
    );
    await readPrompt("Read the goal");
    await user.click(button("See the exercise"));
    await readPrompt("Try the exercise");
    const backedOut = await failExercise();
    await user.tab();
    expect(button("Skip tour")).toHaveFocus();
    await user.tab({ shift: true });
    expect(button("Retry step")).toHaveFocus();
    expect(button("Skip this exercise")).toBeVisible();
    await user.click(button("Back"));
    await readPrompt("Read the goal");
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    act(() => {
      backedOut.fail(new Error("A stale failure."));
      backedOut.complete("A stale outcome.");
    });
    expect(screen.queryByText("A stale failure.")).toBeNull();
    expect(screen.queryByText("A stale outcome.")).toBeNull();
    await user.click(button("See the exercise"));
    await readPrompt("Try the exercise");
    const retrying = await failExercise();
    await user.click(button("Retry step"));
    await readPrompt("Try the exercise");
    expect(button("Do the task")).toHaveFocus();
    const skipped = await failExercise();
    expect(skipped.signal).not.toBe(retrying.signal);
    await user.click(button("Skip this exercise"));
    const required = await readPrompt("Guided tour paused");
    expect(required).toHaveAccessibleDescription("The example failed to load.");
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Skip this exercise" }),
    ).toBeNull();
    expect(button("Retry step")).toHaveFocus();
    await user.click(button("Retry step"));
    const result = await readPrompt("Read the result");
    expect(result).toHaveTextContent("Example. A validated example.");
    const [first, second] = skip.mock.calls;
    expect(skip).toHaveBeenCalledTimes(2);
    expect(first?.[2]).not.toBe(skipped.signal);
    expect(first?.[2]).not.toBe(second?.[2]);
    await user.click(button("Back"));
    const history = await readPrompt("Try the exercise");
    expect(history).toHaveTextContent("Example. A validated example.");
    await user.click(button("Try again"));
    await readPrompt("Try the exercise");
    await failExercise();
    await user.click(button("Skip tour"));
    expect(onSkip).toHaveBeenCalledOnce();
  } finally {
    root.remove();
  }
});
