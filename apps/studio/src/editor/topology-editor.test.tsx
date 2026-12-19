import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { fullLayoutFor, type Layout } from "../round-contract/topology";
import type { WinRules } from "../round-contract/win-rules";
import { decodeLinesDraft, resizeDraftDimensions } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import {
  CandidateBudget,
  LayoutFields,
  PatternFields,
} from "./topology-editor";

describe("topology-editor variable dimensions", () => {
  it("renders dynamic per-reel height pickers 1..=rows and toggles active cells", async () => {
    const user = userEvent.setup();
    const dimensions = { reels: 6, rows: 5 };
    const layout = fullLayoutFor(dimensions);
    const onChange = vi.fn();

    render(
      <LayoutFields
        dimensions={dimensions}
        layout={layout}
        change={onChange}
      />,
    );

    const reel6 = screen.getByLabelText("Reel 6 rows");
    expect(within(reel6).getAllByRole("option")).toHaveLength(5);

    await user.selectOptions(reel6, "3");
    expect(onChange).toHaveBeenLastCalledWith({
      heights: [5, 5, 5, 5, 5, 3],
      inactive: [],
    });

    await user.click(
      screen.getByRole("button", { name: "Layout reel 6, row 5" }),
    );
    expect(onChange).toHaveBeenLastCalledWith({
      heights: [5, 5, 5, 5, 5, 5],
      inactive: [[5, 4]],
    });
  });

  it("renders PatternFields for active cells only on staggered grids", async () => {
    const user = userEvent.setup();
    const dimensions = { reels: 5, rows: 4 };
    const layout: Layout = {
      heights: [3, 4, 4, 4, 3],
      inactive: [[1, 3]],
    };
    const onChange = vi.fn();

    render(
      <PatternFields
        dimensions={dimensions}
        layout={layout}
        patterns={[[[0, 0]]]}
        change={onChange}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Pattern 1 reel 1, row 4" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Pattern 1 reel 2, row 4" }),
    ).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Pattern 1 reel 3, row 4" }),
    );
    expect(onChange).toHaveBeenCalledWith([
      [
        [0, 0],
        [2, 3],
      ],
    ]);
  });

  it("uses v6 uncollapsed ways on 5×3 explicit layout and collapsed ways on v8 non-5×3", () => {
    const classic = decodeLinesDraft(orchardLines);
    const v6WaysSettings: WinRules = {
      between: "sum",
      stack: "highest",
      wilds: [],
      multipliers: [],
      layout: { heights: [3, 2, 3, 3, 3], inactive: [[2, 2]] },
      rules: [
        {
          id: "rule-1",
          kind: "ways",
          direction: "left-to-right",
          minimum: 3,
          priority: 0,
          exclusive: false,
          overlap: true,
          within: "highest-per-path",
          symbols: ["diamond"],
          awards: [{ count: 3, amount: "5" }],
        },
      ],
    };

    const { rerender } = render(
      <CandidateBudget value={classic} settings={v6WaysSettings} />,
    );
    expect(screen.getByText(/Candidate budget · 12 \/ 4,000/)).toBeVisible();

    const resized6x4 = resizeDraftDimensions(classic, { reels: 6, rows: 4 });
    const v8WaysSettings: WinRules = {
      between: "sum",
      stack: "highest",
      wilds: [],
      multipliers: [],
      rules: [
        {
          id: "rule-1",
          kind: "ways",
          direction: "left-to-right",
          minimum: 3,
          priority: 0,
          exclusive: false,
          overlap: true,
          within: "highest-per-path",
          symbols: ["diamond"],
          awards: [
            { count: 3, amount: "5" },
            { count: 6, amount: "50" },
          ],
        },
      ],
    };
    rerender(
      <CandidateBudget
        value={resized6x4}
        settings={v8WaysSettings}
        dimensions={{ reels: 6, rows: 4 }}
      />,
    );
    expect(screen.getByText(/Candidate budget · 1 \/ 4,000/)).toBeVisible();
  });
});
