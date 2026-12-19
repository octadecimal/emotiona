import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedGenerationRun } from "../generation/selection";
import { createStudioDraft } from "../studio-preview/draft";
import { decodeLinesDraft } from "../studio-preview/lines-draft";
import type { LinesDraft } from "../studio-preview/lines-draft";
import { orchardLines } from "../studio-preview/lines-starter";
import type { StudioRegistry, StudioSource } from "../studio-preview/registry";
import { StudioShell } from "../studio-preview/shell";
import {
  PAR_SHEET_ABSENT,
  ParSheetRequestError,
  type ParSheet,
} from "./par-sheet-client";
import { ParSheetWorkspace, type ParSheetSource } from "./par-sheet-view";

const clientMocks = vi.hoisted(() => ({
  fetchParSheet: vi.fn(),
  downloadParSheetFile: vi.fn(),
  copyParSheetMarkdown: vi.fn(),
  printParSheetPdf: vi.fn(),
}));

vi.mock("./par-sheet-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./par-sheet-client")>();
  return {
    ...actual,
    fetchParSheet: (...args: unknown[]) =>
      clientMocks.fetchParSheet(...args) as Promise<{
        sheet: ParSheet;
        etag: string;
      }>,
    downloadParSheetFile: (...args: unknown[]) =>
      clientMocks.downloadParSheetFile(...args) as Promise<{
        filename: string;
        etag: string;
      }>,
    copyParSheetMarkdown: (...args: unknown[]) =>
      clientMocks.copyParSheetMarkdown(...args) as Promise<{ etag: string }>,
    printParSheetPdf: (...args: unknown[]) =>
      clientMocks.printParSheetPdf(...args) as Promise<{ etag: string }>,
  };
});

const sampleRun: SavedGenerationRun = {
  id: "0123456789abcdef0123456789abcdef",
  inputDigest: "b".repeat(64),
  resultDigest: "c".repeat(64),
};

function makeMultiModeSheet(overrides: Partial<ParSheet> = {}): ParSheet {
  return {
    schemaVersion: 1,
    scope: "verified-run",
    options: { includeReelStrips: false, includePayoutLedger: false },
    metadata: {
      title: "Orchard Composed",
      definitionId: "orchard-v8",
      baseModeId: "base",
      mathHash: "a".repeat(64),
      planHash: "b".repeat(64),
      runHash: "c".repeat(64),
      distributionHash: "d".repeat(64),
      evaluatorVersion: 8,
      streamVersion: 1,
      requiredEventCapabilities: [
        "feature-transitions",
        "scoped-variables",
        "grid-transformations",
        "locked-coins",
      ],
      dimensions: { reels: 5, rows: 3 },
      cap: "5000000000",
      capMultiple: "5000×",
    },
    modes: [
      {
        modeId: "base",
        isBase: true,
        inheritance: {
          symbols: "base",
          source: "base",
          lines: "base",
          awards: "base",
          winRules: "base",
        },
        symbols: ["cherry", "coin"],
        source: {
          kind: "cyclic",
          stripLengths: [4, 4, 4, 4, 4],
          totalCycle: "1024",
          symbolMatrix: [
            {
              symbolId: "cherry",
              counts: [3, 3, 3, 3, 3],
              probabilities: Array.from({ length: 5 }, () => ({
                numerator: "3",
                denominator: "4",
              })),
              totalStops: 15,
            },
          ],
        },
        paytable: [
          {
            symbolId: "cherry",
            roles: [],
            payouts: {
              "3": { amount: "1000000", multiple: "1×" },
              "5": { amount: "5000000", multiple: "5×" },
            },
          },
          {
            symbolId: "coin",
            roles: ["trigger"],
            payouts: {},
          },
        ],
        lines: [{ id: "middle", rows: [1, 1, 1, 1, 1] }],
        winRules: {
          between: "sum",
          stack: "highest",
          wilds: [],
          multipliers: [],
          rules: [
            {
              id: "paylines",
              kind: "line",
              direction: "left-to-right",
              minimum: 3,
              priority: 10,
              exclusive: false,
              overlap: true,
              within: "highest-per-path",
              symbols: ["cherry"],
              awards: [],
            },
          ],
        },
      },
      {
        modeId: "free-spins",
        isBase: false,
        inheritance: {
          symbols: "inherited",
          source: "overridden",
          lines: "inherited",
          awards: "overridden",
          winRules: "inherited",
        },
        symbols: ["cherry", "coin"],
        source: {
          kind: "cyclic",
          stripLengths: [2, 2, 2, 2, 2],
          totalCycle: "32",
          symbolMatrix: [],
        },
        paytable: [],
        lines: [],
      },
      {
        modeId: "hold-spin",
        isBase: false,
        inheritance: {
          symbols: "inherited",
          source: "overridden",
          lines: "inherited",
          awards: "inherited",
          winRules: "inherited",
          gridEffects: "overridden",
        },
        symbols: ["coin"],
        source: {
          kind: "independent",
          totalWeight: 10,
          weights: [
            {
              symbolId: "coin",
              weight: 10,
              probability: { numerator: "1", denominator: "1" },
              oneIn: { numerator: "1", denominator: "1" },
            },
          ],
        },
        paytable: [],
        lines: [],
        gridEffects: {
          repeat: "none",
          limit: 0,
          refillTotalWeight: 0,
          refill: [],
          actions: [
            {
              id: "lock-coins",
              kind: "lock",
              select: { kind: "symbol", id: "coin" },
              scope: "feature",
              coinValues: {
                totalWeight: 1,
                expectedValue: { numerator: "2", denominator: "1" },
                entries: [
                  {
                    amount: "2000000",
                    multiple: "2×",
                    weight: 1,
                    probability: { numerator: "1", denominator: "1" },
                  },
                ],
              },
            },
          ],
        },
      },
    ],
    features: [
      {
        modeId: "free-spins",
        priority: 10,
        trigger: {
          symbolId: "coin",
          from: ["base"],
          entryThreshold: 3,
          timing: "initial",
        },
        behavior: {
          kind: "additive",
          initialSpins: 5,
          retriggerThreshold: 3,
          retriggerSpins: 3,
          multiplier: {
            initial: 2,
            increment: 1,
            stepOn: "spin",
            resetPerSpin: false,
            multiplyCoins: false,
          },
        },
      },
    ],
    natural: { status: "multi-spin", evaluatorVersion: 8 },
    finalPool: {
      coverage: { numerator: "1", denominator: "1" },
      missing: { numerator: "0", denominator: "1" },
      rtp: { numerator: "96", denominator: "100" },
      hitRate: { numerator: "35", denominator: "100" },
      profitRate: { numerator: "15", denominator: "100" },
      breakEvenRate: { numerator: "5", denominator: "100" },
      partialReturnRate: { numerator: "15", denominator: "100" },
      zeroWinRate: { numerator: "65", denominator: "100" },
      // Deliberately omit volatilityIndex, standardDeviation, skewness, quantiles, capFrequency
      tailOdds: [
        {
          label: ">=1000×",
          threshold: "1000000000",
          inclusive: true,
          probability: { numerator: "0", denominator: "1" },
          // oneIn omitted
        },
      ],
      payoutBands: [
        {
          label: "0×",
          lower: "0",
          upperExclusive: "1",
          outcomeCount: 1,
          probability: { numerator: "65", denominator: "100" },
          rtp: { numerator: "0", denominator: "1" },
          // mean and varianceShare omitted
        },
      ],
    },
    breakdown: {
      coverage: { numerator: "1", denominator: "1" },
      missing: { numerator: "0", denominator: "1" },
      creditedRtp: { numerator: "96", denominator: "100" },
      seeds: 50,
      grids: 50,
      patterns: 40,
      experiences: 20,
      unexaminedBudget: {
        probability: { numerator: "0", denominator: "1" },
        rtp: { numerator: "0", denominator: "1" },
        isComplete: true,
      },
      modeRtp: [
        {
          modePath: ["base"],
          rtp: { numerator: "96", denominator: "100" },
          shareOfRtp: { numerator: "1", denominator: "1" },
        },
      ],
      featurePerformance: [
        {
          modePath: ["base", "free-spins"],
          entryProbability: { numerator: "0", denominator: "1" },
          // oneIn & avgWinPerEntry omitted
          visitsPerRound: { numerator: "0", denominator: "1" },
          retriggersPerRound: { numerator: "0", denominator: "1" },
          resetsPerRound: { numerator: "0", denominator: "1" },
          rtp: { numerator: "0", denominator: "1" },
        },
      ],
      symbolRtp: [],
      ruleRtp: [],
      awards: [],
      tags: [],
    },
    verification: {
      eligibility: "verified",
      searchedSeeds: 100,
      seedBudget: 100,
      retainedSeeds: 50,
      unclassifiedAttempts: 0,
      retentionPolicy: "per-bucket",
      saturated: true,
      missingProbability: { numerator: "0", denominator: "1" },
      coveredBuckets: 5,
      totalBuckets: 5,
      shortfalls: [],
      seedShortfalls: [],
      blockingReasons: [],
      hasPatternPins: false,
      hasDiversityFits: false,
      buckets: [],
    },
    ...overrides,
  };
}

function renderWithShell(source: ParSheetSource, onStage = vi.fn()) {
  const initial = decodeLinesDraft(orchardLines);
  const draft = createStudioDraft(initial, decodeLinesDraft, "base");
  const studioSource: StudioSource = {
    id: "orchard-lines",
    name: "Orchard Lines",
    label: "Start 5×3 Lines",
    kind: "template",
    input: () => orchardLines,
  };
  const registry: StudioRegistry<LinesDraft> = {
    capabilities: new Set(["lines-export"]),
    decode: decodeLinesDraft,
    modes: () => [],
    sources: [studioSource],
    editors: {
      export: {
        requires: ["lines-export"],
        View: ({ openStage }) => (
          <ParSheetWorkspace source={source} openStage={openStage} />
        ),
      },
    },
    panels: {
      inspector: () => <p>Fallback</p>,
    },
  };
  return render(
    <StudioShell
      available={["export"]}
      draft={draft}
      registry={registry}
      source={studioSource}
      modes={[]}
      stage="export"
      visible
      onStage={onStage}
      exitButton={null}
    />,
  );
}

beforeEach(() => {
  clientMocks.fetchParSheet.mockResolvedValue({
    sheet: makeMultiModeSheet(),
    etag: "a".repeat(64),
  });
  clientMocks.downloadParSheetFile.mockResolvedValue({
    filename: "orchard-composed-par-sheet.md",
    etag: "b".repeat(64),
  });
  clientMocks.copyParSheetMarkdown.mockResolvedValue({ etag: "c".repeat(64) });
  clientMocks.printParSheetPdf.mockResolvedValue({ etag: "d".repeat(64) });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("ParSheetWorkspace sections, mode pills, absent Option rendering, and export inspector", () => {
  it("renders Summary & Math with em-dash for absent Option metrics, navigates sections and mode pills", async () => {
    const user = userEvent.setup();
    renderWithShell({
      kind: "run",
      run: sampleRun,
      owner: "test",
      gameTitle: "Orchard Composed",
    });

    expect(
      await screen.findByRole("heading", { name: "Orchard Composed" }),
    ).toBeVisible();
    // Volatility index KPI is absent -> renders em-dash rather than 0.
    const workspace = screen.getByTestId("par-sheet-workspace");
    expect(within(workspace).getByText("96.00%")).toBeVisible();
    expect(
      within(workspace).getAllByText(PAR_SHEET_ABSENT).length,
    ).toBeGreaterThan(3);

    // Modes & Reels mode pills: Base Game, Free Spins, Hold & Spin
    await user.click(screen.getByRole("button", { name: "Modes & Reels" }));
    const modeGroup = screen.getByRole("group", { name: "PAR sheet modes" });
    expect(
      within(modeGroup).getByRole("button", { name: "Base Game" }),
    ).toHaveAttribute("aria-pressed", "true");
    await user.click(
      within(modeGroup).getByRole("button", { name: "Hold & Spin" }),
    );
    expect(screen.getByText(/Independent cell weights/u)).toBeVisible();
    expect(screen.getByText(/lock-coins/u)).toBeVisible();

    // Paytable & Rules
    await user.click(screen.getByRole("button", { name: "Paytable & Rules" }));
    await user.click(
      within(screen.getByRole("group", { name: "PAR sheet modes" })).getByRole(
        "button",
        { name: "Base Game" },
      ),
    );
    expect(screen.getByText("paylines")).toBeVisible();
    expect(screen.getByText(/5 spins/u)).toBeVisible();

    // Contributions & Tail: absent oneIn and avgWinPerEntry render em-dash
    await user.click(
      screen.getByRole("button", { name: "Contributions & Tail" }),
    );
    expect(screen.getByText(">=1000×")).toBeVisible();
    expect(screen.getByText("base → free-spins")).toBeVisible();
    expect(
      within(workspace).getAllByText(PAR_SHEET_ABSENT).length,
    ).toBeGreaterThanOrEqual(3);
  });

  it("defaults appendix toggles to false, re-fetches on toggle, and triggers print/download/copy actions in right rail", async () => {
    const user = userEvent.setup();
    renderWithShell({
      kind: "run",
      run: sampleRun,
      owner: "test",
      gameTitle: "Orchard Composed",
    });

    expect(
      await screen.findByRole("heading", { name: "Orchard Composed" }),
    ).toBeVisible();

    const inspector = screen.getByRole("complementary", {
      name: "PAR sheet export",
    });
    const stripsToggle = within(inspector).getByRole("checkbox", {
      name: "Full reel strips",
    });
    const ledgerToggle = within(inspector).getByRole("checkbox", {
      name: "Exact payout ledger",
    });
    expect(stripsToggle).not.toBeChecked();
    expect(ledgerToggle).not.toBeChecked();

    expect(clientMocks.fetchParSheet).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "run" }),
      { includeReelStrips: false, includePayoutLedger: false },
      expect.any(AbortSignal),
    );

    await user.click(stripsToggle);
    expect(stripsToggle).toBeChecked();
    expect(clientMocks.fetchParSheet).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "run" }),
      { includeReelStrips: true, includePayoutLedger: false },
      expect.any(AbortSignal),
    );

    await user.click(
      within(inspector).getByRole("button", { name: "Print / Save PDF" }),
    );
    expect(clientMocks.printParSheetPdf).toHaveBeenCalledTimes(1);

    await user.click(
      within(inspector).getByRole("button", {
        name: "Download Markdown (.md)",
      }),
    );
    expect(clientMocks.downloadParSheetFile).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "run" }),
      "markdown",
      { includeReelStrips: true, includePayoutLedger: false },
      expect.any(AbortSignal),
    );

    await user.click(
      within(inspector).getByRole("button", { name: "Download CSV (.csv)" }),
    );
    expect(clientMocks.downloadParSheetFile).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "run" }),
      "csv",
      { includeReelStrips: true, includePayoutLedger: false },
      expect.any(AbortSignal),
    );

    await user.click(
      within(inspector).getByRole("button", { name: "Download HTML (.html)" }),
    );
    expect(clientMocks.downloadParSheetFile).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "run" }),
      "html",
      { includeReelStrips: true, includePayoutLedger: false },
      expect.any(AbortSignal),
    );

    await user.click(
      within(inspector).getByRole("button", { name: "Copy Markdown" }),
    );
    expect(clientMocks.copyParSheetMarkdown).toHaveBeenCalledTimes(1);
    expect(
      within(inspector).getByText(/Verified Markdown copied/u),
    ).toBeVisible();
  });

  it("surfaces actionable inline messaging on 422 par_sheet_too_large", async () => {
    clientMocks.fetchParSheet.mockRejectedValueOnce(
      new ParSheetRequestError(
        422,
        "Response too large",
        "par_sheet_too_large",
      ),
    );
    const initial = decodeLinesDraft(orchardLines);
    const draft = createStudioDraft(initial, decodeLinesDraft, "base");
    renderWithShell({
      kind: "draft",
      draft,
      gameTitle: "Orchard Lines",
    });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      /8 MiB.*Full reel strips.*Exact payout ledger/u,
    );
  });
});
