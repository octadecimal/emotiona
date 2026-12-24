import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { HistoryRun } from "../../runs/history";
import type { RunMatch } from "../../runs/draft-notice";
import { SavedResultsPanel } from "./saved-results-panel";

const state = vi.hoisted(() => ({ runs: [] as unknown[] }));

vi.mock("../../stage-kit/saved-game-id", () => ({
  useStudioSavedGameId: () => "game",
}));
vi.mock("../../runs/selection", () => ({
  useGenerationSelection: () => ({
    owner: "owner",
    current: null,
    saved: [],
    historyRuns: state.runs,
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
