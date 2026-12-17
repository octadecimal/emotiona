import { webcrypto } from "node:crypto";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveLines } from "../round-contract/resolution";
import { createStudioDraft } from "./draft";
import { fitIdentity } from "./fit-candidate";
import { fitSession } from "./fit-session";
import { fitSettings } from "./fit-settings";
import { FitView } from "./fit-view";
import { decodeLinesDraft, linesAuthoringJson } from "./lines-draft";
import type { LinesDraft } from "./lines-draft";
import { orchardLines } from "./lines-starter";
import type { StudioRegistry, StudioSource } from "./registry";
import { StudioShell } from "./shell";
import { phoneMediaQuery } from "./sticky-chrome";

vi.mock("./host", () => ({
  useStudioPreviewViewer: () => "test",
}));

const originalMatchMedia = Object.getOwnPropertyDescriptor(
  window,
  "matchMedia",
);

function setPhoneViewport(phone: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      media: query,
      matches: query === phoneMediaQuery ? phone : false,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => true,
    }),
  });
}

const source: StudioSource = {
  id: "midnight-valley",
  label: "Midnight Valley",
  name: "Midnight Valley",
  description: "Starter 5x3 lines draft",
  kind: "quick",
  input: () => orchardLines,
};

function makeRegistry(): StudioRegistry<LinesDraft> {
  return {
    capabilities: new Set(["lines", "targets", "fit"]),
    decode: decodeLinesDraft,
    modes: () => [],
    sources: [source],
    editors: {
      optimize: { View: FitView, requires: [] },
    },
    panels: {
      inspector: () => <p>Fallback inspector</p>,
    },
  };
}

function renderOptimize(initialDraft: LinesDraft = orchardLines) {
  const draft = createStudioDraft(initialDraft, decodeLinesDraft, "base");
  const openStage = vi.fn();
  const result = render(
    <StudioShell
      available={["game", "targets", "optimize", "generate"]}
      draft={draft}
      registry={makeRegistry()}
      source={source}
      modes={[]}
      stage="optimize"
      visible
      onStage={openStage}
      exitButton={<button type="button">Return</button>}
    />,
  );
  return { ...result, draft, openStage };
}

async function seedReport(
  draft: ReturnType<typeof createStudioDraft<LinesDraft>>,
) {
  const original = draft.revision.get().value;
  const reelScope = { kind: "reel", reel: 0 } as const;
  const settings = fitSettings(original, reelScope, Array<number>(32).fill(0));
  const identity = await fitIdentity(original);
  const stripA = [
    "cherry",
    "bell",
    "diamond",
    "lemon",
    "cherry",
    "star",
    "bell",
    "lemon",
    "bell",
    "cherry",
  ];
  const stripB = [...stripA];
  stripB[8] = "diamond";
  const hashA = (
    await resolveLines(
      linesAuthoringJson({
        ...original,
        strips: [stripA, ...original.strips.slice(1)],
      }),
    )
  ).mathHash;
  const hashB = (
    await resolveLines(
      linesAuthoringJson({
        ...original,
        strips: [stripB, ...original.strips.slice(1)],
      }),
    )
  ).mathHash;
  const candidateA = {
    iteration: 4,
    snapshotHash: hashA,
    metrics: {
      rounds: 128,
      totalUnits: "122000000",
      hits: 44,
      distinctPayouts: 12,
    },
    edits: {
      awards: [],
      counts: [
        { reel: 0, symbolId: "seven", count: 0 },
        { reel: 0, symbolId: "bell", count: 3 },
      ],
    },
  };
  const candidateB = {
    iteration: 2,
    snapshotHash: hashB,
    metrics: {
      rounds: 128,
      totalUnits: "118000000",
      hits: 42,
      distinctPayouts: 10,
    },
    edits: {
      awards: [],
      counts: [
        { reel: 0, symbolId: "seven", count: 0 },
        { reel: 0, symbolId: "diamond", count: 2 },
      ],
    },
  };
  const report = {
    version: 1,
    driver: "lines-optimizer-v1",
    snapshotHash: identity.mathHash,
    targetHash: identity.targetHash,
    method: "sampled",
    roundsPerCandidate: 128,
    iterationBudget: settings.iterations,
    maxSeconds: settings.maxSeconds,
    pointsInBudget: 8,
    iterationsEvaluated: 8,
    stopReason: "space-exhausted",
    baselineMetrics: {
      rounds: 128,
      totalUnits: "110000000",
      hits: 36,
      distinctPayouts: 8,
    },
    ranked: [candidateA, candidateB],
    convergence: [
      { afterIteration: 2, snapshotHash: hashB },
      { afterIteration: 4, snapshotHash: hashA },
    ],
    rejections: { "reel-count-bounds": 6 },
  };

  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init?: RequestInit) => {
      if (path.endsWith("/result"))
        return Promise.resolve(Response.json(report));
      const body =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as { id?: string })
          : {};
      return Promise.resolve(
        Response.json({
          id: body.id ?? "job",
          snapshotHash: identity.mathHash,
          seedCount: 8,
          cursor: 8,
          state: "succeeded",
          failure: null,
        }),
      );
    }),
  );

  const session = fitSession(draft);
  session.setScope(reelScope);
  await session.start("test");
  return { candidateA, candidateB };
}

describe("FitView (Slice 8 Optimize visual fidelity)", () => {
  beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    setPhoneViewport(false);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalMatchMedia) {
      Object.defineProperty(window, "matchMedia", originalMatchMedia);
    }
  });

  it("mounts tuning controls, colored priority sliders, and Protected values in the single right rail", async () => {
    const user = userEvent.setup();
    const lockedDraft = decodeLinesDraft({
      ...orchardLines,
      paytable: {
        increment: "0.1",
        rules: [
          { symbolId: "seven", count: 5, policy: "Locked" },
          {
            symbolId: "diamond",
            count: 4,
            policy: "Bounded",
            min: "4",
            max: "8",
          },
        ],
      },
      lockedStops: [{ reel: 0, stop: 0 }],
    });

    renderOptimize(lockedDraft);

    const rail = screen.getByRole("complementary", { name: "Search settings" });
    expect(rail).toBeInTheDocument();
    expect(screen.getByText("Fallback inspector")).not.toBeVisible();

    // Protected values appear in the right rail
    expect(within(rail).getByText("◆ Protected values")).toBeInTheDocument();
    expect(
      within(rail).getByText("Seven · 5 matches locked at 100×"),
    ).toBeInTheDocument();
    expect(
      within(rail).getByText("Diamond · 4 matches bounded to 4–8×"),
    ).toBeInTheDocument();
    expect(
      within(rail).getByText("Reel 1 · 1 locked stop"),
    ).toBeInTheDocument();

    // Basic | Advanced switch lives in the right rail with per-objective slider colors
    await user.click(within(rail).getByRole("button", { name: "Advanced" }));
    const expectedColors = [
      ["RTP accuracy", "rgb(104, 229, 202)"],
      ["Hit rate accuracy", "rgb(119, 197, 250)"],
      ["Fewer edits", "rgb(193, 163, 255)"],
      ["Outcome diversity", "rgb(255, 193, 123)"],
    ] as const;
    for (const [label, color] of expectedColors) {
      const slider = within(rail).getByLabelText(label);
      expect(slider).toHaveStyle({ accentColor: color });
    }
  });

  it("renders multi-candidate aspect-preserving convergence chart, clickable candidate rows, and white-to-teal diffs in the rail", async () => {
    const user = userEvent.setup();
    const { draft } = renderOptimize();
    await seedReport(draft);

    // Convergence chart avoids preserveAspectRatio="none" and draws multiple circular markers
    const svg = await screen.findByRole("img", {
      name: "Candidate estimates by search iteration",
    });
    expect(svg.getAttribute("preserveAspectRatio")).toBeNull();
    expect(svg.querySelectorAll("circle").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Start \d+\.\d+%/u)).toBeInTheDocument();
    expect(document.querySelector(".studio-fit-meter i")).toBeInTheDocument();

    // Compare candidates puts ranked rows before metric comparison
    const comparison = screen.getByRole("region", {
      name: "Candidate comparison",
    });
    const ranked = within(comparison).getByRole("region", {
      name: "Ranked candidates",
    });
    const metrics = within(comparison).getByRole("table", {
      name: "Selected candidate natural odds",
    });
    expect(
      ranked.compareDocumentPosition(metrics) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Right rail switched to Candidate A with white-to-teal diffs
    const rail = screen.getByRole("complementary", { name: "Candidate A" });
    const changes = within(rail).getByRole("region", {
      name: "Candidate changes",
    });
    const diffItem = within(changes)
      .getByText(/Reel 1 · Bell/u)
      .closest("li");
    expect(diffItem).not.toBeNull();
    expect(diffItem?.querySelector("strong")).toHaveTextContent("3 stops");

    // Clicking the second candidate switches inspector to Candidate B
    const candidate2Btn = within(ranked).getByRole("button", {
      name: "Candidate 2",
    });
    await user.click(candidate2Btn);
    expect(
      screen.getByRole("complementary", { name: "Candidate B" }),
    ).toBeInTheDocument();
    expect(candidate2Btn).toHaveAttribute("aria-pressed", "true");
    expect(candidate2Btn.closest('[role="row"]')).toHaveAttribute(
      "data-selected",
      "true",
    );

    // Edit search scope returns rail to tuning mode
    await user.click(screen.getByRole("button", { name: "Edit search scope" }));
    expect(
      screen.getByRole("complementary", { name: "Search settings" }),
    ).toBeInTheDocument();
  });

  it("opens the phone modal sheet on explicit candidate tap, never passively on mount", async () => {
    setPhoneViewport(true);
    const user = userEvent.setup();
    const { draft } = renderOptimize();

    // Sheet is closed on mount
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await seedReport(draft);
    // Sheet stays closed passively when report finishes
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // Tapping a candidate opens the phone modal sheet directly to Candidate A
    await user.click(
      await screen.findByRole("button", { name: "Candidate 4" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Candidate A" });
    expect(
      within(dialog).getByRole("button", { name: "Apply candidate" }),
    ).toBeInTheDocument();
  });
});
