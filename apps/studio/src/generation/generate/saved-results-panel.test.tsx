import { act, fireEvent, render, screen } from "@testing-library/react";
import { Activity } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HistoryRun } from "../../runs/history";
import type { RunMatch } from "../../runs/draft-notice";
import { resetToasts, ToastHost } from "../../stage-kit/toast";
import { SavedResultsPanel } from "./saved-results-panel";

const state = vi.hoisted(() => ({
  runs: [] as unknown[],
  keepRun: undefined as (() => Promise<void>) | undefined,
}));

vi.mock("../../stage-kit/saved-game-id", () => ({
  useStudioSavedGameId: () => "game",
}));
vi.mock("../../runs/selection", () => ({
  useGenerationSelection: () => ({
    owner: "owner",
    current: null,
    saved: [],
    historyRuns: state.runs,
    keepRun: state.keepRun,
  }),
  verifyGenerationArtifacts: vi.fn(),
}));

const id = "1".repeat(32);

function badge(run: Partial<HistoryRun>, match: RunMatch) {
  state.runs = [
    {
      id,
      createdAt: 1,
      seeds: 1,
      state: "succeeded",
      available: true,
      input: "a",
      result: "b",
      expires: null,
      associatedGameId: "game",
      ...run,
    },
  ];
  const view = render(<SavedResultsPanel shown={{ id, match }} />);
  const text = screen.getByRole("listitem").querySelector(".ui-chip");
  const label = text?.textContent;
  view.unmount();
  return label;
}

describe("Saved results badge for the shown run", () => {
  it("follows the comparison only for a run linked to this game", () => {
    expect(badge({}, "matches")).toBe("Matching result");
    expect(badge({}, "changed")).toBe("Earlier version");
    expect(badge({}, "unconfirmed")).toBe("This game");
    expect(badge({}, "checking")).toBe("This game");
    expect(badge({ associatedGameId: "other" }, "matches")).toBe("Other game");
    expect(badge({ associatedGameId: null }, "matches")).toBe("Account run");
    expect(badge({ state: "failed" }, "matches")).toBe("Shortfall");
    expect(badge({ state: "paused" }, "changed")).toBe("Paused");
  });
});

describe("Keeping a saved result", () => {
  afterEach(() => {
    resetToasts();
    state.keepRun = undefined;
  });
  const message = "Keeping the result didn’t finish. Try again.";
  const panel = (mode: "visible" | "hidden", hidden = false) => (
    <div hidden={hidden}>
      <Activity mode={mode}>
        <SavedResultsPanel />
      </Activity>
    </div>
  );

  it.each(["stays on screen", "is hidden", "is covered", "closes"])(
    "reports a failure once when the panel %s",
    async (then) => {
      state.runs = [
        {
          id,
          createdAt: 1,
          seeds: 1,
          state: "succeeded",
          available: true,
          bookmarked: false,
          input: "a",
          result: "b",
          expires: 4_000_000_000,
          associatedGameId: "game",
        },
      ];
      let fail = () => {};
      state.keepRun = () =>
        new Promise((_, reject) => {
          fail = () => reject(new Error("offline"));
        });
      render(<ToastHost />);
      const view = render(panel("visible"));
      fireEvent.click(screen.getByRole("button", { name: /^Keep / }));
      if (then === "is hidden") view.rerender(panel("hidden"));
      if (then === "is covered") view.rerender(panel("visible", true));
      if (then === "closes") view.unmount();
      await act(async () => {
        fail();
        await Promise.resolve();
      });
      // Back on screen, the line says nothing the message already said.
      if (then !== "closes") view.rerender(panel("visible"));
      const inline = screen.queryByText(
        "Could not keep this result. Try again.",
      );
      if (then === "stays on screen") {
        expect(inline).toBeVisible();
        expect(screen.queryByText(message)).toBeNull();
      } else {
        expect(screen.getByText(message)).toBeVisible();
        expect(inline).toBeNull();
      }
    },
  );
});
