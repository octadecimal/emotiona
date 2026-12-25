import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStudioDraft } from "../model/draft";
import { decodeLinesDraft } from "../model/lines-draft";
import * as scenarioClient from "./lines-scenario-client";
import { orchardLines } from "../model/lines-starter";
import { PathBoard, PathOverlay, pathPositions } from "./path-board";
import { studioRegistry } from "../studio/production";
import { StudioShell } from "../studio/shell";

async function renderGameInShell(
  tab: "Paylines" | "Win rules",
  initial = decodeLinesDraft(orchardLines),
) {
  const user = userEvent.setup();
  const draft = createStudioDraft(initial, decodeLinesDraft, "base");
  const source = studioRegistry.sources[0]!;
  render(
    <StudioShell
      available={["game", "targets", "optimize"]}
      draft={draft}
      registry={studioRegistry}
      source={source}
      modes={studioRegistry.modes(initial)}
      stage="game"
      visible
      onStage={() => undefined}
      exitButton={null}
    />,
  );
  await user.click(screen.getByRole("button", { name: tab }));
  await screen.findByRole("region", {
    name: tab === "Paylines" ? "Payline editor" : "Painted scenario",
  });
  return { user, draft };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Paylines and Win Rules visual fidelity", () => {
  it("renders Paylines line status, overlays, duplicate rows and inspector actions", async () => {
    const { user, draft } = await renderGameInShell("Paylines");
    const editor = screen.getByRole("region", { name: "Payline editor" });
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    const heading = within(editor).getByRole("heading", { level: 2 });
    expect(heading).toHaveTextContent("Line 4");
    expect(heading).toHaveTextContent("Line 4");

    const lines = within(editor).getByRole("group", { name: "Base lines" });
    expect(
      within(lines).getByRole("button", { name: "Line 1 enabled" }),
    ).toHaveTextContent("Line 1");
    expect(
      within(lines).getByRole("button", { name: "Line 4 enabled" }),
    ).toHaveTextContent("Line 4");

    const overlay = within(editor).getByRole("radiogroup", {
      name: "Path overlay",
    });
    within(overlay).getByRole("radio", { name: "Selected" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(within(overlay).getByRole("radio", { name: "All" })).toHaveFocus();
    expect(within(overlay).getByRole("radio", { name: "All" })).toBeChecked();
    const board = within(editor).getByRole("group", {
      name: "Payline positions",
    });
    expect(board.querySelectorAll("polyline.studio-path-muted")).toHaveLength(
      4,
    );
    const trace = board.querySelectorAll("polyline.studio-path-trace");
    expect(trace).toHaveLength(1);
    expect(trace[0]?.getAttribute("pathLength")).toBe("1");

    await user.click(
      within(inspector).getByRole("button", { name: "Duplicate" }),
    );
    expect(heading).toHaveTextContent("Line 6");
    expect(within(editor).getAllByText("Off", { exact: true })).toHaveLength(1);
    expect(
      within(lines).getByRole("switch", { name: "Line 6" }),
    ).toBeDisabled();
    const duplicateThumb = within(lines).getByRole("button", {
      name: "Line 6 disabled",
    });
    expect(duplicateThumb).toHaveTextContent("Line 6");
    expect(duplicateThumb).toHaveAttribute("data-duplicate", "true");

    await user.click(within(editor).getByRole("radio", { name: "Coverage" }));
    expect(board.querySelectorAll(".studio-path-heatval")).toHaveLength(15);

    expect(
      within(inspector).getByRole("heading", { name: "Line coverage" }),
    ).toBeVisible();
    expect(
      within(inspector).getByRole("switch", { name: "On" }),
    ).toBeDisabled();
    expect(
      within(inspector).queryByRole("button", { name: "Test in Win rules" }),
    ).toBeNull();
    expect(screen.getAllByLabelText("Unique lines")).toHaveLength(1);

    await user.click(
      within(inspector).getByRole("button", { name: /^Remove$/u }),
    );
    expect(draft.revision.get().value.lines).toHaveLength(5);

    await user.click(
      screen.getByRole("button", { name: /^Test in Win rules$/u }),
    );
    expect(
      screen.getByRole("region", { name: "Painted scenario" }),
    ).toBeVisible();
  });

  it("renders Win Rules Test grid above clickable .ruleset cards and portals interactive ScenarioInspector", async () => {
    vi.spyOn(scenarioClient, "evaluateScenario").mockResolvedValue({
      total: 26_000_000n,
      trace: [
        {
          lineId: "top",
          matchedPrefix: 3,
          matches: [
            {
              amount: 1_000_000n,
              positions: [
                [0, 0],
                [1, 0],
                [2, 0],
              ],
              disposition: "accepted",
              symbolId: "diamond",
              count: 3,
            },
          ],
        },
        {
          lineId: "valley",
          matchedPrefix: 5,
          matches: [
            {
              amount: 25_000_000n,
              positions: [
                [0, 0],
                [1, 1],
                [2, 2],
                [3, 1],
                [4, 0],
              ],
              disposition: "accepted",
              symbolId: "diamond",
              count: 5,
            },
          ],
        },
      ],
      candidates: undefined,
    });

    const { user, draft } = await renderGameInShell("Win rules");
    const scenario = screen.getByRole("region", { name: "Painted scenario" });
    await waitFor(() => {
      expect(
        within(scenario).getByLabelText("Scenario award"),
      ).toHaveTextContent("26×");
    });

    const grid = within(scenario).getByRole("group", { name: "Scenario grid" });
    const ruleset = within(scenario).getByRole("group", { name: "Win rules" });
    const configure = within(scenario).getByRole("button", {
      name: /Grid and layout/u,
    });
    expect(
      grid.compareDocumentPosition(ruleset) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      ruleset.compareDocumentPosition(configure) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const lineRuleCard = within(ruleset).getByRole("button", {
      name: /Line wins/u,
    });
    expect(lineRuleCard).toHaveTextContent("26×");
    await user.click(lineRuleCard);

    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    expect(
      within(inspector).getByRole("heading", { name: "Line wins" }),
    ).toBeVisible();
    expect(within(inspector).getByText("L2 1× + L4 25×")).toBeVisible();
    expect(
      within(inspector).getByRole("button", { name: /Active lines/u }),
    ).toBeVisible();
    expect(
      within(inspector).getByRole("button", { name: /Awards.*Paytable/u }),
    ).toBeVisible();

    await user.selectOptions(
      within(inspector).getByLabelText("Direction"),
      "right-to-left",
    );
    expect(draft.revision.get().value.winRules?.rules[0]?.direction).toBe(
      "right-to-left",
    );

    await user.selectOptions(
      within(inspector).getByLabelText("Minimum matches"),
      "4",
    );
    expect(draft.revision.get().value.winRules?.rules[0]?.minimum).toBe(4);

    await user.selectOptions(
      within(scenario).getByLabelText("Award resolution"),
      "highest",
    );
    expect(draft.revision.get().value.winRules?.between).toBe("sum");
    expect(
      screen.queryByRole("button", { name: "Continue to Targets" }),
    ).not.toBeInTheDocument();
    const apply = screen.getByRole("button", { name: "Apply win rules" });
    expect(apply).toHaveClass("button-primary");
    await user.click(apply);
    expect(draft.revision.get().value.winRules?.between).toBe("highest");

    await user.click(
      within(inspector).getByRole("button", { name: /Active lines/u }),
    );
    expect(
      screen.getByRole("region", { name: "Payline editor" }),
    ).toBeVisible();
  });

  it("matches PathOverlay viewBox and cell centers to measured board dimensions while keeping mini thumbnails 500x300", () => {
    let observerCallback: ResizeObserverCallback | undefined;
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          observerCallback = callback;
        }
        observe = observe;
        unobserve = vi.fn();
        disconnect = disconnect;
      },
    );

    const rectSpy = vi
      .spyOn(SVGSVGElement.prototype, "getBoundingClientRect")
      .mockImplementation(() => ({
        width: 780,
        height: 184,
        top: 0,
        left: 0,
        right: 780,
        bottom: 184,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }));

    const { container } = render(
      <div>
        <PathBoard
          label="Measured board"
          cell={(_, __, index) => <span key={index} />}
          overlay={
            <PathOverlay
              lines={[pathPositions([0, 0, 0, 0, 0])]}
              selected={pathPositions([0, 1, 2, 1, 0])}
              traceKey="v-line"
            />
          }
        />
        <PathOverlay
          lines={[]}
          selected={pathPositions([0, 1, 2, 1, 0])}
          mini
        />
      </div>,
    );

    const board = screen.getByRole("group", { name: "Measured board" });
    board.style.columnGap = "3px";
    board.style.rowGap = "3px";
    expect(observe).toHaveBeenCalledTimes(1);

    // Re-trigger with styled board gaps applied
    act(() => {
      observerCallback?.([], {} as ResizeObserver);
    });

    const boardSvg = board.querySelector("svg")!;
    expect(boardSvg.getAttribute("viewBox")).toBe("0 0 780 184");
    expect(boardSvg.hasAttribute("preserveAspectRatio")).toBe(false);

    const trace = boardSvg.querySelector("polyline.studio-path-trace")!;
    expect(trace.getAttribute("pathLength")).toBe("1");
    const points = trace
      .getAttribute("points")!
      .split(" ")
      .map((pair) => pair.split(",").map(Number));
    // First reel center: (780 - 4*3)/5 / 2 = 76.8; fifth reel center: 780 - 76.8 = 703.2
    expect(points[0]?.[0]).toBeCloseTo(76.8, 3);
    expect(points[4]?.[0]).toBeCloseTo(703.2, 3);
    // Middle row center: 184 / 2 = 92; bottom row center: 184 - (184 - 2*3)/3 / 2 = 154.333...
    expect(points[1]?.[1]).toBeCloseTo(92, 3);
    expect(points[2]?.[1]).toBeCloseTo(154.333, 3);

    const circles = boardSvg.querySelectorAll("circle");
    expect(circles).toHaveLength(5);
    expect(Number(circles[0]?.getAttribute("cx"))).toBeCloseTo(76.8, 3);
    expect(Number(circles[4]?.getAttribute("cx"))).toBeCloseTo(703.2, 3);

    // Resize updates viewBox dynamically
    rectSpy.mockImplementation(() => ({
      width: 360,
      height: 150,
      top: 0,
      left: 0,
      right: 360,
      bottom: 150,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }));
    act(() => {
      observerCallback?.([], {} as ResizeObserver);
    });
    expect(boardSvg.getAttribute("viewBox")).toBe("0 0 360 150");

    // Mini thumbnail retains 500x300 viewBox and preserveAspectRatio="none"
    const svgs = container.querySelectorAll("svg");
    const miniSvg = svgs[1]!;
    expect(miniSvg.getAttribute("viewBox")).toBe("0 0 500 300");
    expect(miniSvg.getAttribute("preserveAspectRatio")).toBe("none");

    vi.unstubAllGlobals();
  });
});
