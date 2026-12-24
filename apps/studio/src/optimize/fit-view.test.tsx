import { optimizeActions } from "../fit/optimize-action-state";
import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getPreferences,
  resetPreferences,
  updatePreferences,
} from "../preferences/store";
import * as soundEngine from "../preferences/sound-engine";
import { STUDIO_PREFERENCES_STORAGE_KEY } from "../preferences/types";
import { resolveLines } from "../round-contract/resolution";
import { createStudioDraft } from "../model/draft";
import * as evolutionTimeline from "./evolution-timeline";
import { fitIdentity } from "../fit/fit-candidate";
import { fitPresets } from "../fit/fit-ranking";
import { fitSession } from "../fit/fit-session";
import { fitSettings, geneticPresets } from "../fit/fit-settings";
import { FitView } from "./fit-view";
import {
  decodeLinesDraft,
  linesAuthoringJson,
  resizeDraftDimensions,
} from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import {
  featureIndependentWeights,
  withFeatureIndependentWeights,
} from "../model/mode-overrides";
import { orchardLines } from "../model/lines-starter";
import { defaultBuyBonusMode } from "../model/wager-modes";
import { orchardFreeSpins } from "../model/orchard-free-spins";
import type { StudioRegistry, StudioSource } from "../model/registry";
import { StudioShell } from "../studio/shell";
import { phoneMediaQuery } from "../stage-kit/sticky-chrome";

vi.mock("../stage-kit/viewer", () => ({
  useStudioViewer: () => "test",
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
  id: "orchard-free-spins",
  label: "Orchard Free Spins",
  name: "Orchard Free Spins",
  description: "5x3 lines draft with Free Spins",
  kind: "quick",
  input: () => orchardFreeSpins,
};

function makeRegistry(): StudioRegistry<LinesDraft> {
  return {
    capabilities: new Set(["lines", "targets", "fit"]),
    decode: decodeLinesDraft,
    modes: () => [],
    sources: [source],
    editors: {
      optimize: { ...optimizeActions, View: FitView, requires: [] },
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

async function seedLatticeReport(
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

async function seedGeneticReport(
  draft: ReturnType<typeof createStudioDraft<LinesDraft>>,
  exactPayoutEvidence?: unknown,
) {
  const original = draft.revision.get().value;
  const identity = await fitIdentity(original);
  const expectedNext = decodeLinesDraft(
    withFeatureIndependentWeights(
      {
        ...original,
        awards: original.awards.map((award) =>
          award.symbolId === "cherry" && award.count === 3
            ? { ...award, multiplier: "0.7" }
            : award,
        ),
      },
      featureIndependentWeights(original)?.map(([id, w]) =>
        id === "bell" ? ([id, 34] as const) : ([id, w] as const),
      ),
    ),
  );
  const candidateHash = (await resolveLines(linesAuthoringJson(expectedNext)))
    .mathHash;
  const editsA = {
    awards: [{ symbolId: "cherry", count: 3, amount: "700000" }],
    counts: [],
    baseWeights: [],
    featureWeights: [{ symbolId: "bell", weight: 34 }],
    stripArrangements: [],
  };
  const trainBase = {
    rounds: 256,
    totalUnits: "235000000",
    hits: 80,
    distinctPayouts: 12,
  };
  const trainBest = {
    rounds: 256,
    totalUnits: "245200000",
    hits: 89,
    distinctPayouts: 16,
  };
  const holdoutBase = {
    rounds: 8192,
    totalUnits: "7520000000",
    hits: 2556,
    distinctPayouts: 16,
  };
  const holdoutBest = {
    rounds: 8192,
    totalUnits: "7848000000",
    hits: 2850,
    distinctPayouts: 18,
  };
  const holdoutConfidence = {
    rtpLowPpm: 939_000,
    rtpHighPpm: 977_000,
    rtpSePpm: 9_600,
    hitLowPpm: 341_000,
    hitHighPpm: 355_000,
  };

  const gen0 = {
    generation: 0,
    bestSnapshotHash: identity.mathHash,
    bestLoss: { numerator: "4", denominator: "10" },
    bestLossPpm: 400_000,
    medianLossPpm: 400_000,
    p25LossPpm: 400_000,
    p75LossPpm: 400_000,
    worstLossPpm: 400_000,
    bestMetrics: trainBase,
    bestEdits: {
      awards: [],
      counts: [],
      baseWeights: [],
      featureWeights: [],
      stripArrangements: [],
    },
    isBreakthrough: false,
    population: [
      {
        snapshotHash: identity.mathHash,
        rtpPpm: 918_000,
        hitPpm: 312_000,
        lossPpm: 400_000,
        editCount: 0,
        distinctPayouts: 12,
        origin: "baseline",
      },
    ],
    rejectedCount: 0,
    rejections: {},
    uniqueEvaluated: 1,
    totalEvaluated: 1,
  };

  const gen1 = {
    generation: 1,
    bestSnapshotHash: candidateHash,
    bestLoss: { numerator: "41", denominator: "1000" },
    bestLossPpm: 41_000,
    medianLossPpm: 160_000,
    p25LossPpm: 90_000,
    p75LossPpm: 220_000,
    worstLossPpm: 310_000,
    bestMetrics: trainBest,
    bestEdits: editsA,
    isBreakthrough: true,
    population: [
      {
        snapshotHash: candidateHash,
        rtpPpm: 958_000,
        hitPpm: 348_000,
        lossPpm: 41_000,
        editCount: 2,
        distinctPayouts: 16,
        origin: "elite",
        parentRtpPpm: 918_000,
        parentHitPpm: 312_000,
      },
      {
        snapshotHash: identity.mathHash,
        rtpPpm: 932_000,
        hitPpm: 325_000,
        lossPpm: 185_000,
        editCount: 1,
        distinctPayouts: 14,
        origin: "crossover",
        parentRtpPpm: 918_000,
        parentHitPpm: 312_000,
      },
      {
        snapshotHash: identity.mathHash,
        rtpPpm: 926_000,
        hitPpm: 319_000,
        lossPpm: 240_000,
        editCount: 2,
        distinctPayouts: 13,
        origin: "mutation",
        parentRtpPpm: 918_000,
        parentHitPpm: 312_000,
      },
    ],
    rejectedCount: 1,
    rejections: { "award-order": 1 },
    uniqueEvaluated: 14,
    totalEvaluated: 17,
  };

  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init?: RequestInit) => {
      if (
        path === "/api/studio/lines-feasibility" &&
        exactPayoutEvidence !== undefined
      ) {
        return Promise.resolve(Response.json({ exactPayoutEvidence }));
      }
      if (path === "/api/generation/jobs") {
        const body =
          typeof init?.body === "string"
            ? (JSON.parse(init.body) as { id?: string })
            : {};
        return Promise.resolve(
          Response.json({
            id: body.id ?? "ga-job",
            snapshotHash: identity.mathHash,
            seedCount: 3,
            cursor: 0,
            state: "queued",
            failure: null,
          }),
        );
      }
      if (path.includes("/progress")) {
        const jobId = path.split("/")[4] ?? "ga-job";
        return Promise.resolve(
          Response.json({
            version: 2,
            driver: "lines-optimizer-v2",
            id: jobId,
            state: "succeeded",
            failure: null,
            phase: "complete",
            snapshotHash: identity.mathHash,
            targetHash: identity.targetHash,
            cursor: 3,
            seedCount: 3,
            since: 0,
            method: "sampled",
            trainingRounds: 256,
            holdoutRounds: 8192,
            totalGenerations: 1,
            generationsCompleted: 1,
            holdoutSteps: 1,
            populationSize: 16,
            totalEvaluated: 17,
            uniqueEvaluated: 14,
            evalsPerSecond: 215,
            baselineTrainingMetrics: trainBase,
            rejections: { "award-order": 1 },
            generations: [gen0, gen1],
          }),
        );
      }
      if (path.endsWith("/result")) {
        return Promise.resolve(
          Response.json({
            version: 2,
            driver: "lines-optimizer-v2",
            snapshotHash: identity.mathHash,
            targetHash: identity.targetHash,
            method: "sampled",
            trainingRounds: 256,
            holdoutRounds: 8192,
            totalGenerations: 1,
            generationsCompleted: 1,
            populationSize: 16,
            eligibleEdits: 54,
            priority: fitPresets.rtp.weights,
            totalEvaluated: 17,
            uniqueEvaluated: 14,
            holdoutVerified: true,
            stopReason: "iteration-limit",
            baselineMetrics: holdoutBase,
            baselineTrainingMetrics: trainBase,
            baselineHoldoutConfidence: holdoutConfidence,
            ranked: [
              {
                snapshotHash: candidateHash,
                genome: {
                  awards: [],
                  reelCounts: [],
                  baseWeights: [],
                  featureWeights: [],
                  stripArrangements: [],
                },
                edits: editsA,
                editCount: 2,
                firstGeneration: 1,
                origin: "elite",
                trainingMetrics: trainBest,
                holdoutMetrics: holdoutBest,
                holdoutConfidence,
                trainingLoss: { numerator: "41", denominator: "1000" },
                holdoutLoss: { numerator: "41", denominator: "1000" },
              },
            ],
            rejections: { "award-order": 1 },
            generations: [gen0, gen1],
          }),
        );
      }
      return Promise.reject(new Error(`Unexpected fetch path: ${path}`));
    }),
  );

  const session = fitSession(draft);
  session.setGeneticConfig(geneticPresets.quick);
  await session.start("test", { sampleSeed: Array<number>(32).fill(5) });
  return { expectedNext, candidateHash };
}

describe("FitView (Slice 3 Evolution Cockpit + Lattice coexistence)", () => {
  beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    window.localStorage.clear();
    resetPreferences();
    setPhoneViewport(false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetPreferences();
    window.localStorage.clear();
    if (originalMatchMedia) {
      Object.defineProperty(window, "matchMedia", originalMatchMedia);
    }
  });

  it("shows one Before you run panel instead of empty result views", () => {
    renderOptimize(decodeLinesDraft(orchardFreeSpins));
    const panel = screen.getByRole("region", { name: "Optimization summary" });
    expect(panel).toHaveTextContent("Before you run");
    expect(panel).toHaveTextContent("Paytable awards, Base reel counts");
    expect(panel).toHaveTextContent(
      "Top 8 finalists verified on 16,384 independent rounds before Apply",
    );
    for (const name of [
      "Fitness convergence",
      "Population swarm",
      "Top champions",
      "Ranked trials",
      "Adjusted values",
    ])
      expect(screen.queryByRole("region", { name })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Jump to end" }),
    ).not.toBeInTheDocument();
    expect(
      document.querySelector(".studio-shell-shead .ui-chip"),
    ).toHaveTextContent("Ready");
  });

  it("does not call an independent-weight game cyclic before a run", () => {
    renderOptimize(
      decodeLinesDraft({ ...orchardLines, source: "independent" }),
    );
    const panel = screen.getByRole("region", { name: "Optimization summary" });
    expect(panel).toHaveTextContent("independent weights");
    expect(panel).not.toHaveTextContent("cyclic");
  });

  it("keeps the applied results in view until the session drops them", async () => {
    const user = userEvent.setup();
    const { draft } = renderOptimize(decodeLinesDraft(orchardFreeSpins));
    await seedGeneticReport(draft);
    const diffs = () =>
      screen.getByRole("region", { name: "Candidate changes" }).textContent;
    await screen.findByRole("region", { name: "Candidate changes" });
    const before = diffs();
    await user.click(screen.getByRole("button", { name: "Apply Champion A" }));
    await screen.findByRole("button", { name: "Undo fit" });
    const summary = () =>
      screen.queryByRole("region", { name: "Optimization summary" });
    expect(summary()).not.toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Top champions" }),
    ).toBeInTheDocument();
    expect(diffs()).toBe(before);
    expect(
      screen.queryByRole("button", { name: "Apply Champion A" }),
    ).not.toBeInTheDocument();

    // A new priority discards the stashed comparison, as it does for Undo.
    act(() => fitSession(draft).setPreset("hit"));
    expect(
      screen.queryByRole("region", { name: "Top champions" }),
    ).not.toBeInTheDocument();
    expect(summary()).not.toBeInTheDocument();
  });

  it("carries Verified in the heading and keeps the canonical hash under Details", async () => {
    const user = userEvent.setup();
    const { draft } = renderOptimize(decodeLinesDraft(orchardFreeSpins));
    await seedGeneticReport(draft);
    const head = document.querySelector(".studio-shell-shead");
    expect(head).toHaveTextContent("✓ Verified");
    const values = await screen.findByRole("region", {
      name: "Adjusted values",
    });
    expect(values).not.toHaveTextContent("sha256");
    expect(
      within(values).getByRole("radio", { name: "Free Spins weights" }),
    ).toBeInTheDocument();
    const rail = screen.getByRole("complementary", { name: "Candidate A" });
    await user.click(within(rail).getByText("Details"));
    expect(within(rail).getByText("Canonical hash")).toBeVisible();
  });

  it("warns before applying a candidate that cannot pay a planned exact return", async () => {
    const user = userEvent.setup();
    const { draft } = renderOptimize(decodeLinesDraft(orchardFreeSpins));
    const { expectedNext } = await seedGeneticReport(draft, [
      { payout: "500000", method: "impossible" },
    ]);
    await user.click(
      await screen.findByRole("button", { name: "Jump to end" }),
    );
    await user.click(screen.getByRole("button", { name: "Apply Champion A" }));

    expect(await screen.findByText(/0\.5×.*impossible/u)).toBeVisible();
    expect(
      screen.getByRole("alertdialog", { name: "Planned payouts at risk" }),
    ).toHaveAccessibleDescription(/0\.5×.*impossible/u);
    expect(draft.revision.get().value.awards).toEqual(orchardFreeSpins.awards);
    await user.click(screen.getByRole("button", { name: "Apply anyway" }));
    expect(
      await screen.findByRole("button", { name: "Undo fit" }),
    ).toBeVisible();
    expect(draft.revision.get().value.awards).toEqual(expectedNext.awards);
  });

  it("mounts the Genetic Evolution Cockpit by default with single status region, chimes off, mutual-exclusion scope, colored sliders, and Protected values", async () => {
    const user = userEvent.setup();
    const lockedDraft = decodeLinesDraft({
      ...orchardFreeSpins,
      paytable: {
        increment: "0.1",
        rules: [
          { symbolId: "seven", count: 5, policy: "Locked" },
          {
            symbolId: "diamond",
            count: 4,
            policy: "Bounded",
            min: "2",
            max: "5",
          },
        ],
      },
      lockedStops: [{ reel: 0, stop: 0 }],
    });

    renderOptimize(lockedDraft);

    // Exactly one role="status" inside the cockpit
    const cockpit = document.querySelector('[data-tour="optimize-card"]');
    expect(cockpit).not.toBeNull();
    expect(cockpit?.querySelectorAll('[role="status"]').length).toBe(1);

    // Right rail mounts Optimize tuning with GA selected by default
    const rail = screen.getByRole("complementary", { name: "Optimize tuning" });
    expect(rail).toBeInTheDocument();
    expect(
      within(rail).getByRole("radio", { name: "Evolve (genetic)" }),
    ).toBeChecked();
    expect(
      within(rail).getByRole("radio", { name: "Step search" }),
    ).not.toBeChecked();

    // Mutual exclusion: enabling Reel arrangement unchecks Base reel counts
    const reelCountsBox = within(rail).getByRole("checkbox", {
      name: /Base reel counts/u,
    });
    const arrBox = within(rail).getByRole("checkbox", {
      name: /Reel arrangement/u,
    });
    expect(reelCountsBox).toBeChecked();
    expect(arrBox).not.toBeChecked();
    await user.click(arrBox);
    expect(arrBox).toBeChecked();
    expect(reelCountsBox).not.toBeChecked();

    // Protected values disclosure contains locked/bounded rules + scatter exemption
    await user.click(within(rail).getByText(/Protected values/u));
    expect(
      within(rail).getByText(
        /Star \(Free Spins scatter\) exempt from cross-tier order/u,
      ),
    ).toBeInTheDocument();
    expect(
      within(rail).getByText(/Seven · 5 matches locked/u),
    ).toBeInTheDocument();
    expect(
      within(rail).getByText(/Diamond · 4 matches bounded to 2–5×/u),
    ).toBeInTheDocument();
    expect(
      within(rail).getByText("Reel 1 · 1 locked stop"),
    ).toBeInTheDocument();

    // Advanced priority sliders preserve per-objective accent colors
    await user.click(within(rail).getByText(/Advanced weights/u));
    // jsdom has no Tailwind build. Resolve the data tokens on this rail.
    const styles = readFileSync("src/styles.css", "utf8");
    const expectedColors = [
      ["RTP accuracy", "--color-bucket-5", "#6789fd", "rgb(103, 137, 253)"],
      ["Hit rate accuracy", "--color-bucket-1", "#5ebef2", "rgb(94, 190, 242)"],
      ["Fewer edits", "--color-bucket-2", "#a18aff", "rgb(161, 138, 255)"],
      [
        "Outcome diversity",
        "--color-bucket-4",
        "#ffbd7d",
        "rgb(255, 189, 125)",
      ],
    ] as const;
    for (const [label, token, hex, color] of expectedColors) {
      expect(styles).toContain(`${token}: ${hex};`);
      rail.style.setProperty(token, hex);
      const slider = within(rail).getByLabelText(label);
      expect(slider).toHaveStyle({ accentColor: color });
    }
  });

  it("renders Holdout-Verified GA champions, keyboard roving tabindex on Swarm dots, scrubber, Genome Strip, and Apply + Undo", async () => {
    const user = userEvent.setup();
    const { draft } = renderOptimize(decodeLinesDraft(orchardFreeSpins));
    const { expectedNext } = await seedGeneticReport(draft);

    // Jump to end to inspect Gen 1 swarm dots & genome
    const endBtn = await screen.findByRole("button", { name: "Jump to end" });
    await user.click(endBtn);

    // Swarm dots use roving tabindex with ArrowRight / End / Home navigation
    let swarm = screen.getByRole("region", { name: "Population swarm" });
    const dots = within(swarm).getAllByRole("button");
    expect(dots.length).toBe(3);
    expect(dots[0]).toHaveAttribute("tabindex", "0");
    expect(dots[1]).toHaveAttribute("tabindex", "-1");
    dots[0]?.focus();
    await user.keyboard("{ArrowRight}");
    expect(dots[1]).toHaveAttribute("tabindex", "0");
    expect(dots[0]).toHaveAttribute("tabindex", "-1");
    await user.keyboard("{End}");
    expect(dots[2]).toHaveAttribute("tabindex", "0");
    await user.keyboard("{Home}");
    expect(dots[0]).toHaveAttribute("tabindex", "0");

    // Lockstep scrubber exists with accessible label
    const scrubber = screen.getByRole("slider", { name: "Scrub generation" });
    expect(scrubber).toBeInTheDocument();

    // Holdout-verified leaderboard row opens Candidate A inspector with verified diffs
    const leaderboard = screen.getByRole("region", { name: "Top champions" });
    const champRow = within(leaderboard).getByRole("button", {
      name: /Champion A/u,
    });
    await user.click(champRow);

    const rail = screen.getByRole("complementary", { name: "Candidate A" });
    expect(
      within(rail).getByRole("heading", { name: "Champion A" }),
    ).toBeInTheDocument();
    expect(within(rail).getByText("✓ Verified")).toBeInTheDocument();
    expect(within(rail).getByText(/Cherry · 3 matches/u)).toBeInTheDocument();
    expect(within(rail).getByText("Bell")).toBeInTheDocument();

    // Apply Champion A and verify Undo fit reverts cleanly
    const applyBtn = screen.getByRole("button", {
      name: "Apply Champion A",
    });
    expect(applyBtn).not.toBeDisabled();
    await user.click(applyBtn);
    const undoBtn = await screen.findByRole("button", { name: "Undo fit" });

    expect(draft.revision.get().value.awards).toEqual(expectedNext.awards);
    expect(featureIndependentWeights(draft.revision.get().value)).toEqual(
      featureIndependentWeights(expectedNext),
    );

    await user.click(undoBtn);
    const restoredScrubber = () =>
      screen.getByRole("slider", { name: "Scrub generation" });
    swarm = screen.getByRole("region", { name: "Population swarm" });
    expect(restoredScrubber()).toHaveValue("1");
    expect(within(swarm).getAllByRole("button")).toHaveLength(3);
    expect(within(swarm).getByText("A")).toBeVisible();
    expect(
      screen.getByRole("region", { name: "Adjusted values" }),
    ).toHaveTextContent(/2 of \d+ changed/u);
    expect(draft.revision.get().value.awards).toEqual(orchardFreeSpins.awards);
    // Global Redo restores the applied state. Undo restores the same verified report.
    act(() => draft.redo());
    expect(screen.queryByText(/no longer matches/u)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Continue to Generate" }),
    ).toBeEnabled();
    act(() => draft.undo());
    expect(restoredScrubber()).toHaveValue("1");
    act(() => draft.setPending(true, "optimize"));
    expect(
      screen.getByRole("button", { name: "Apply Champion A" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Run again" })).toBeDisabled();
    act(() => draft.setPending(false));
    const reapply = screen.getByRole("button", { name: "Apply Champion A" });
    await user.click(reapply);
    expect(
      await screen.findByRole("button", { name: "Continue to Generate" }),
    ).toBeEnabled();
    expect(draft.revision.get().value.awards).toEqual(expectedNext.awards);
  });

  it.each(["priority", "strategy", "edit"] as const)(
    "discards the restored comparison after redo followed by a change (%s)",
    async (change) => {
      const draft = createStudioDraft(
        decodeLinesDraft(orchardFreeSpins),
        decodeLinesDraft,
        "base",
      );
      await seedGeneticReport(draft);
      const session = fitSession(draft);
      await session.apply();
      draft.undo();
      expect(session.geneticState.get().kind).toBe("report");
      draft.redo();
      if (change === "priority") session.setWeight("rtp", 7);
      if (change === "strategy") {
        session.setStrategy("lattice");
        session.setStrategy("genetic");
      }
      if (change === "edit") {
        draft.edit("New draft", (value) => ({ ...value }));
        expect(session.geneticState.get().kind).toBe("idle");
        draft.undo();
      }
      session.undo();
      expect(session.geneticState.get().kind).toBe("idle");
    },
  );

  it("restores a lattice comparison on repeated undo until another priority supersedes it", async () => {
    const draft = createStudioDraft(orchardLines, decodeLinesDraft, "base");
    await seedLatticeReport(draft);
    const session = fitSession(draft);
    const initial = session.state.get();
    await session.apply();
    draft.undo();
    expect(session.state.get()).toBe(initial);
    draft.redo();
    expect(session.state.get().kind).toBe("idle");
    session.undo();
    expect(session.state.get()).toBe(initial);
    draft.redo();
    session.setWeight("hit", 11);
    draft.undo();
    expect(session.state.get().kind).toBe("idle");
  });

  it("keeps the configured budget as frames arrive and limits scrubbing to available history", async () => {
    const { draft } = renderOptimize(decodeLinesDraft(orchardFreeSpins));
    await seedGeneticReport(draft);
    const session = fitSession(draft);
    const result = session.geneticState.get();
    if (result.kind !== "report") throw Error("Missing report");
    const progress = {
      kind: "running",
      cursor: 1,
      phase: "queued",
      totalGenerations: 24,
      generationsCompleted: 1,
      trainingRounds: 256,
      holdoutRounds: 8192,
      totalEvaluated: 17,
      uniqueEvaluated: 14,
      baselineTraining: null,
      rejections: [],
      generations: result.comparison.report.generations,
    } as const;
    act(() => session.geneticState.set(progress));
    const slider = screen.getByRole("slider", { name: "Scrub generation" });
    expect(slider).toHaveAttribute("max", "1");
    expect(screen.getByText("G24")).toBeVisible();
    expect(screen.getByText(/Gen \d+ \/ 24/u)).toBeVisible();
    act(() =>
      session.geneticState.set({
        ...progress,
        untilTarget: true,
        totalGenerations: 200,
      }),
    );
    expect(screen.queryByText(/Gen \d+ \//u)).not.toBeInTheDocument();
    expect(slider).toHaveAttribute("max", "1");
    act(() =>
      session.geneticState.set({
        ...result,
        comparison: {
          ...result.comparison,
          report: {
            ...result.comparison.report,
            totalGenerations: 200,
            stopReason: "user-stopped",
          },
        },
      }),
    );
    expect(screen.getByText(/Gen \d+ \/ 1$/u)).toBeVisible();
  });

  it("preserves clean Lattice (BFS) coexistence with Trial space, Convergence, clickable Candidate rows, and diffs", async () => {
    const user = userEvent.setup();
    const { draft } = renderOptimize();
    await seedLatticeReport(draft);

    expect(
      await screen.findByRole("region", { name: "Trial space" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Lattice convergence" }),
    ).toBeInTheDocument();

    const ranked = screen.getByRole("region", { name: "Ranked trials" });
    const rail = screen.getByRole("complementary", { name: "Candidate A" });
    const changes = within(rail).getByRole("region", {
      name: "Candidate changes",
    });
    expect(within(changes).getByText(/Reel 1 · Bell/u)).toBeInTheDocument();
    expect(within(changes).getByText("3 stops")).toBeInTheDocument();

    const candidate2Btn = within(ranked).getByRole("button", {
      name: /Candidate 2/u,
    });
    await user.click(candidate2Btn);
    expect(
      screen.getByRole("complementary", { name: "Candidate B" }),
    ).toBeInTheDocument();
    expect(candidate2Btn).toHaveAttribute("aria-pressed", "true");
    expect(candidate2Btn).toHaveAttribute("data-selected", "true");

    await user.click(
      screen.getByRole("button", { name: "Edit search tuning" }),
    );
    expect(
      screen.getByRole("complementary", { name: "Optimize tuning" }),
    ).toBeInTheDocument();
  });

  it("keeps the phone sheet closed until a tap and changes the dock action when a report loads", async () => {
    setPhoneViewport(true);
    const user = userEvent.setup();
    const { draft } = renderOptimize();

    // The dock starts with Run and the sheet stays closed.
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Run optimization" }),
    ).toBeInTheDocument();

    await seedLatticeReport(draft);
    // The dock switches to Apply without opening a sheet.
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Run optimization" }),
    ).not.toBeInTheDocument();

    // Tapping a candidate opens the phone modal sheet directly to Candidate A
    await user.click(
      await screen.findByRole("button", { name: /Candidate 4/u }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Candidate A" });
    expect(
      within(dialog).getByRole("button", { name: "Apply Candidate A" }),
    ).toBeInTheDocument();
  });

  it("shows conditional extended gene toggles, Maximum Return policy badge, Clipped/Excluded/Unclassified diagnostics, and extended parameter diffs", async () => {
    const user = userEvent.setup();
    const policyDraft = decodeLinesDraft({
      ...orchardFreeSpins,
      maximumReturnPolicy: { version: 1, kind: "pool-exclusion" },
      winRules: {
        between: "sum",
        stack: "highest",
        wilds: [],
        multipliers: [],
        rules: [
          {
            id: "scatter-star",
            kind: "scatter",
            direction: "left-to-right",
            minimum: 3,
            priority: 1,
            exclusive: false,
            overlap: true,
            within: "highest",
            symbols: ["star"],
            awards: [{ count: 3, amount: "2000000" }],
          },
        ],
      },
    });
    const { draft } = renderOptimize(policyDraft);

    // Command bar displays active Maximum Return policy badge
    expect(screen.getByText("Pool exclusion")).toBeInTheDocument();

    // Tuning rail shows conditional Win rule awards and Free Spins rules checkboxes
    const rail = screen.getByRole("complementary", { name: "Optimize tuning" });
    const ruleAwardsBox = within(rail).getByRole("checkbox", {
      name: /Win rule awards/u,
    });
    const fsRulesBox = within(rail).getByRole("checkbox", {
      name: /Free Spins rules/u,
    });
    expect(ruleAwardsBox).toBeChecked();
    expect(fsRulesBox).not.toBeChecked();
    await user.click(fsRulesBox);
    expect(fsRulesBox).toBeChecked();

    // Seed a PoolExclusion report with Excluded rounds + Rule Award & Free Spins rule edits
    const original = draft.revision.get().value;
    const identity = await fitIdentity(original);
    const nextDraft = decodeLinesDraft({
      ...original,
      winRules: {
        ...original.winRules!,
        rules: original.winRules!.rules.map((rule) =>
          rule.id === "scatter-star"
            ? { ...rule, awards: [{ count: 3, amount: "2500000" }] }
            : rule,
        ),
      },
      freeSpins: {
        ...original.freeSpins!,
        initialSpins: original.freeSpins!.initialSpins + 2,
      },
    });
    const candidateHash = (await resolveLines(linesAuthoringJson(nextDraft)))
      .mathHash;
    const edits = {
      awards: [],
      counts: [],
      baseWeights: [],
      featureWeights: [],
      stripArrangements: [],
      ruleAwards: [{ ruleId: "scatter-star", count: 3, amount: "2500000" }],
      freeSpinsRules: { initialSpins: original.freeSpins!.initialSpins + 2 },
    };
    const holdoutMetrics = {
      rounds: 8192,
      eligibleRounds: 8180,
      excluded: 12,
      overLimit: 12,
      hits: 2800,
      totalUnits: "7800000000",
      distinctPayouts: 16,
      maxPayout: "1500000000",
    };
    const trainMetrics = {
      rounds: 256,
      eligibleRounds: 254,
      excluded: 2,
      hits: 85,
      totalUnits: "242000000",
      distinctPayouts: 12,
    };

    vi.stubGlobal(
      "fetch",
      vi.fn((path: string, init?: RequestInit) => {
        if (path === "/api/generation/jobs") {
          const body =
            typeof init?.body === "string"
              ? (JSON.parse(init.body) as { id?: string })
              : {};
          return Promise.resolve(
            Response.json({
              id: body.id ?? "ga-policy",
              snapshotHash: identity.mathHash,
              seedCount: 3,
              cursor: 0,
              state: "queued",
              failure: null,
            }),
          );
        }
        if (path.includes("/progress")) {
          const jobId = path.split("/")[4] ?? "ga-policy";
          return Promise.resolve(
            Response.json({
              version: 2,
              driver: "lines-optimizer-v2",
              id: jobId,
              state: "succeeded",
              failure: null,
              phase: "complete",
              snapshotHash: identity.mathHash,
              targetHash: identity.targetHash,
              cursor: 3,
              seedCount: 3,
              since: 0,
              method: "sampled",
              trainingRounds: 256,
              holdoutRounds: 8192,
              totalGenerations: 1,
              generationsCompleted: 1,
              holdoutSteps: 1,
              populationSize: 16,
              totalEvaluated: 16,
              uniqueEvaluated: 12,
              baselineTrainingMetrics: trainMetrics,
              rejections: {},
              generations: [],
            }),
          );
        }
        if (path.endsWith("/result")) {
          return Promise.resolve(
            Response.json({
              version: 2,
              driver: "lines-optimizer-v2",
              snapshotHash: identity.mathHash,
              targetHash: identity.targetHash,
              method: "sampled",
              maximumReturnPolicy: { version: 1, kind: "pool-exclusion" },
              trainingRounds: 256,
              holdoutRounds: 8192,
              totalGenerations: 1,
              generationsCompleted: 1,
              populationSize: 16,
              eligibleEdits: 10,
              priority: fitPresets.rtp.weights,
              totalEvaluated: 16,
              uniqueEvaluated: 12,
              holdoutVerified: true,
              stopReason: "iteration-limit",
              baselineMetrics: holdoutMetrics,
              baselineTrainingMetrics: trainMetrics,
              ranked: [
                {
                  snapshotHash: candidateHash,
                  genome: {
                    awards: [],
                    reelCounts: [],
                    baseWeights: [],
                    featureWeights: [],
                    stripArrangements: [],
                  },
                  edits,
                  editCount: 2,
                  firstGeneration: 1,
                  origin: "elite",
                  trainingMetrics: trainMetrics,
                  holdoutMetrics,
                  holdoutConfidence: {
                    rtpLowPpm: 940_000,
                    rtpHighPpm: 970_000,
                    rtpSePpm: 7_500,
                    hitLowPpm: 332_000,
                    hitHighPpm: 352_000,
                  },
                  trainingLoss: { numerator: "1", denominator: "20" },
                  holdoutLoss: { numerator: "1", denominator: "25" },
                },
              ],
              rejections: {},
              generations: [],
            }),
          );
        }
        return Promise.reject(new Error(`Unexpected path: ${path}`));
      }),
    );

    const session = fitSession(draft);
    session.setGeneticConfig(geneticPresets.quick);
    await session.start("test", { sampleSeed: Array<number>(32).fill(9) });

    // Holdout footer shows Excluded diagnostic and eligible rounds
    const leaderboard = screen.getByRole("region", { name: "Top champions" });
    expect(
      within(leaderboard).getByText(/8,180\/8,192 eligible/u),
    ).toBeInTheDocument();
    expect(within(leaderboard).getByText(/Excluded 12/u)).toBeInTheDocument();

    // Candidate inspector displays policy badge, Excluded diagnostic, and Rule/FS Rule diffs
    await user.click(
      within(leaderboard).getByRole("button", { name: /Champion A/u }),
    );
    const candRail = screen.getByRole("complementary", { name: "Candidate A" });
    expect(within(candRail).getByText("Pool exclusion")).toBeInTheDocument();
    expect(within(candRail).getByText("Excluded 12")).toBeInTheDocument();
    expect(
      within(candRail).getByText(/scatter-star · 3 matches/u),
    ).toBeInTheDocument();
    expect(within(candRail).getByText(/Initial spins/u)).toBeInTheDocument();
  });

  it("displays and clears paytableSymbolId row filter when opened from Paytable inspector (H3)", async () => {
    const user = userEvent.setup();
    const { draft } = renderOptimize(decodeLinesDraft(orchardFreeSpins));
    const session = fitSession(draft);
    session.openGeneticScope({
      awards: true,
      reelCounts: false,
      baseWeights: false,
      featureWeights: false,
      stripArrangement: false,
      paytableSymbolId: "cherry",
    });

    const rail = screen.getByRole("complementary", { name: "Optimize tuning" });
    expect(await within(rail).findByText("Cherry only")).toBeInTheDocument();
    await user.click(
      within(rail).getByRole("button", { name: "Clear paytable row filter" }),
    );
    expect(session.geneticScope.get().paytableSymbolId).toBeUndefined();
    expect(within(rail).queryByText("Cherry only")).not.toBeInTheDocument();
  });

  it("supports Until target preset, editable tolerances, award-only Hit auto-disable, and Stop & verify", async () => {
    const user = userEvent.setup();
    const { draft } = renderOptimize(decodeLinesDraft(orchardFreeSpins));
    const rail = screen.getByRole("complementary", { name: "Optimize tuning" });

    // Pick Until target preset -> shows editable tolerance inputs & Swarm target tolerance box
    await user.click(
      within(rail).getByRole("radio", { name: /Until target/u }),
    );
    const rtpInput = within(rail).getByLabelText(
      "RTP tolerance in percentage points",
    );
    const hitInput = within(rail).getByLabelText(
      "Hit rate tolerance in percentage points",
    );
    expect(rtpInput).toHaveValue(0.2);
    expect(hitInput).toHaveValue(0.5);
    expect(
      screen.getByRole("region", { name: "Optimization summary" }),
    ).toHaveTextContent("within ±0.20pp / ±0.50pp hit");

    // Switching to an award-only scope auto-disables Hit tolerance and discloses why
    await user.click(within(rail).getByLabelText(/Base reel counts/i));
    await user.click(within(rail).getByLabelText(/Free Spins weights/i));
    expect(hitInput).toBeDisabled();
    expect(
      within(rail).getByText(/Hit rate is unchanged by an award-only scope/u),
    ).toBeInTheDocument();

    // Re-enable Base reel counts -> Hit tolerance re-enables automatically
    await user.click(within(rail).getByLabelText(/Base reel counts/i));
    expect(hitInput).toBeEnabled();

    // Test Stop & verify while running an Until target job
    const original = draft.revision.get().value;
    const identity = await fitIdentity(original);
    let stopped = false;
    let pollCount = 0;
    const stopCalls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string | URL, init?: RequestInit) => {
        const path = String(url);
        if (path === "/api/generation/jobs") {
          const body =
            typeof init?.body === "string"
              ? (JSON.parse(init.body) as { id?: string })
              : {};
          return Promise.resolve(
            new Response(
              JSON.stringify({
                id: body.id ?? "until-stop",
                state: "queued",
                snapshotHash: identity.mathHash,
                seedCount: 502,
                cursor: 0,
              }),
            ),
          );
        }
        if (path.endsWith("/stop")) {
          const jobId = path.split("/")[4] ?? "until-stop";
          stopCalls.push(path);
          stopped = true;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                id: jobId,
                state: "running",
                snapshotHash: identity.mathHash,
                seedCount: 502,
                cursor: 2,
              }),
            ),
          );
        }
        if (path.includes("/progress")) {
          pollCount += 1;
          const jobId = path.split("/")[4] ?? "until-stop";
          return Promise.resolve(
            new Response(
              JSON.stringify({
                version: 2,
                driver: "lines-optimizer-v2",
                id: jobId,
                state: stopped && pollCount >= 2 ? "succeeded" : "running",
                phase: stopped && pollCount >= 2 ? "complete" : "evolving",
                snapshotHash: identity.mathHash,
                cursor: 2,
                seedCount: 502,
                since: 0,
                method: "sampled",
                trainingRounds: 512,
                holdoutRounds: 16_384,
                confirmRounds: 256_000,
                untilTarget: true,
                stopRequested: stopped,
                targetStop: {
                  rtpTolerancePpm: 1_000,
                  hitTolerancePpm: 2_500,
                  confirmRounds: 256_000,
                },
                totalGenerations: 500,
                generationsCompleted: 1,
                holdoutSteps: 1,
                populationSize: 24,
                totalEvaluated: 48,
                uniqueEvaluated: 45,
                rejections: {},
                generations: [],
              }),
            ),
          );
        }
        if (path.endsWith("/result")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                version: 2,
                driver: "lines-optimizer-v2",
                snapshotHash: identity.mathHash,
                targetHash: identity.targetHash,
                method: "sampled",
                support: {
                  awards: true,
                  reelCounts: true,
                  baseWeights: false,
                  featureWeights: true,
                  stripArrangement: true,
                },
                trainingRounds: 512,
                holdoutRounds: 16_384,
                confirmRounds: 256_000,
                targetStop: {
                  rtpTolerancePpm: 1_000,
                  hitTolerancePpm: 2_500,
                  confirmRounds: 256_000,
                },
                confirmationChecks: 1,
                totalGenerations: 500,
                generationsCompleted: 1,
                populationSize: 24,
                eligibleEdits: 48,
                priority: fitPresets.rtp.weights,
                totalEvaluated: 48,
                uniqueEvaluated: 45,
                holdoutVerified: true,
                stopReason: "user-stopped",
                baselineMetrics: {
                  rounds: 16_384,
                  hits: 5_000,
                  totalUnits: String(16_384 * 940_000),
                  distinctPayouts: 12,
                },
                ranked: [
                  {
                    snapshotHash: identity.mathHash,
                    genome: {
                      awards: [],
                      reelCounts: [],
                      baseWeights: [],
                      featureWeights: [],
                      stripArrangements: [],
                    },
                    edits: {
                      awards: [],
                      counts: [],
                      baseWeights: [],
                      featureWeights: [],
                      stripArrangements: [],
                    },
                    editCount: 0,
                    firstGeneration: 0,
                    origin: "baseline",
                    trainingMetrics: {
                      rounds: 512,
                      hits: 156,
                      totalUnits: String(512 * 940_000),
                      distinctPayouts: 12,
                    },
                    holdoutMetrics: {
                      rounds: 16_384,
                      hits: 5_000,
                      totalUnits: String(16_384 * 940_000),
                      distinctPayouts: 12,
                    },
                    holdoutConfidence: {
                      rtpLowPpm: 920_000,
                      rtpHighPpm: 960_000,
                      rtpSePpm: 10_000,
                      hitLowPpm: 298_000,
                      hitHighPpm: 312_000,
                    },
                    trainingLoss: { numerator: "1", denominator: "10" },
                    holdoutLoss: { numerator: "1", denominator: "10" },
                  },
                ],
                rejections: {},
                generations: [],
              }),
            ),
          );
        }
        return Promise.reject(new Error(`Unexpected path: ${path}`));
      }),
    );

    const session = fitSession(draft);
    const runPromise = session.start("test", {
      sampleSeed: Array<number>(32).fill(12),
    });

    const stopBtn = await screen.findByRole("button", {
      name: "Stop & verify",
    });
    await user.click(stopBtn);
    await runPromise;

    expect(stopCalls).toHaveLength(1);
    expect(
      screen.getByText(
        /Stopped at Gen 1 · best candidates verified on holdout/u,
      ),
    ).toBeInTheDocument();
  });

  it("summarizes active arrangement constraints using per-reel layout heights", async () => {
    const user = userEvent.setup();
    const staggered = resizeDraftDimensions(
      decodeLinesDraft(orchardLines),
      { reels: 5, rows: 5 },
      { heights: [2, 4, 5, 4, 2], inactive: [] },
    );
    const configured = decodeLinesDraft({
      ...staggered,
      reelWeights: [
        {
          // Reel 1 (height 2): maxVisible=2 is unrestricted -> should NOT appear as active
          reel: 0,
          rows: [
            {
              symbolId: "cherry",
              weight: 10,
              minSeparation: 0,
              maxStack: 4096,
              maxVisible: 2,
            },
          ],
        },
        {
          // Reel 3 (height 5): maxVisible=3 IS restricted -> SHOULD appear as active
          reel: 2,
          rows: [
            {
              symbolId: "cherry",
              weight: 10,
              minSeparation: 0,
              maxStack: 4096,
              maxVisible: 3,
            },
          ],
        },
      ],
    });
    renderOptimize(configured);
    const rail = within(
      screen.getByRole("complementary", { name: "Optimize tuning" }),
    );
    await user.click(rail.getByText(/Protected values/i));
    expect(
      rail.getByText(/Reel 3 · arrangement limits active/i),
    ).toBeInTheDocument();
    expect(
      rail.queryByText(/Reel 1 · arrangement limits active/i),
    ).not.toBeInTheDocument();
  });

  it("renders Wager cost gene controls and Price discovery only preset on active Buy Bonus draft", async () => {
    const user = userEvent.setup();
    const buyFs = defaultBuyBonusMode("free-spins");
    const buyDraft = decodeLinesDraft({
      ...orchardFreeSpins,
      wagerModes: [buyFs],
      activeWagerModeId: buyFs.id,
    });
    const { draft } = renderOptimize(buyDraft);
    const session = fitSession(draft);

    const wagerCheckbox = screen.getByLabelText("Wager cost");
    expect(wagerCheckbox).not.toBeChecked();

    await user.click(
      screen.getByRole("button", { name: "Price discovery only" }),
    );
    expect(wagerCheckbox).toBeChecked();
    expect(screen.getByLabelText("Wager cost min")).toBeInTheDocument();
    expect(screen.getByLabelText("Wager cost max")).toBeInTheDocument();
    expect(screen.getByLabelText("Wager cost step")).toBeInTheDocument();
    expect(session.priority.get().weights).toEqual({
      rtp: 100,
      hit: 0,
      edits: 0,
      diversity: 0,
    });
    expect(session.geneticScope.get().wagerCost).toBe(true);
    expect(session.geneticScope.get().awards).toBe(false);
  });

  it("persists Optimize chimes in unified preferences and unmutes master sound when toggled on while muted", async () => {
    const user = userEvent.setup();
    const { draft } = renderOptimize(decodeLinesDraft(orchardFreeSpins));
    await seedGeneticReport(draft);

    const chimeBtn = screen.getByRole("button", { name: /^Chimes /u });
    expect(chimeBtn).toHaveAttribute("aria-pressed", "false");

    // Start muted with zero volume; clicking the inline bell unmutes master and enables optimization.
    act(() => {
      updatePreferences({
        sound: {
          enabled: false,
          volume: 0,
          categories: { optimization: false },
        },
      });
    });
    await user.click(chimeBtn);
    expect(chimeBtn).toHaveAttribute("aria-pressed", "true");
    expect(window.localStorage.getItem("emotiona.optimize.chimes")).toBeNull();
    expect(getPreferences().sound.enabled).toBe(true);
    expect(getPreferences().sound.volume).toBeGreaterThan(0);
    expect(getPreferences().sound.categories.optimization).toBe(true);
    expect(
      JSON.parse(
        window.localStorage.getItem(STUDIO_PREFERENCES_STORAGE_KEY) ?? "{}",
      ) as {
        sound?: { enabled?: boolean; categories?: { optimization?: boolean } };
      },
    ).toMatchObject({
      sound: { enabled: true, categories: { optimization: true } },
    });

    // Clicking off disables only optimization category, keeping master sound enabled.
    await user.click(chimeBtn);
    expect(chimeBtn).toHaveAttribute("aria-pressed", "false");
    expect(getPreferences().sound.enabled).toBe(true);
    expect(getPreferences().sound.categories.optimization).toBe(false);

    // When master is enabled with volume 0 and optimization true, bell renders off and one click restores 0.7 volume.
    act(() => {
      updatePreferences({
        sound: { enabled: true, volume: 0, categories: { optimization: true } },
      });
    });
    expect(chimeBtn).toHaveAttribute("aria-pressed", "false");
    await user.click(chimeBtn);
    expect(chimeBtn).toHaveAttribute("aria-pressed", "true");
    expect(getPreferences().sound.enabled).toBe(true);
    expect(getPreferences().sound.volume).toBe(0.7);
    expect(getPreferences().sound.categories.optimization).toBe(true);
  });

  it("unlocks Web Audio on trusted Run evolution click when Optimize chimes are persisted ON", async () => {
    const user = userEvent.setup();
    const unlockSpy = vi
      .spyOn(soundEngine, "unlockAudio")
      .mockImplementation(() => undefined);

    updatePreferences({
      sound: { enabled: true, volume: 0.7, categories: { optimization: true } },
    });

    const { draft } = renderOptimize(decodeLinesDraft(orchardFreeSpins));
    const session = fitSession(draft);
    const startSpy = vi.spyOn(session, "start").mockResolvedValue(undefined);

    const runBtn = screen.getAllByRole("button", {
      name: /Run optimization/i,
    })[0];
    expect(runBtn).toBeDefined();
    await user.click(runBtn!);

    expect(unlockSpy).toHaveBeenCalledTimes(1);
    expect(startSpy).toHaveBeenCalledTimes(1);

    // When Optimize chimes are off, clicking Run optimization does not eagerly unlock Web Audio.
    unlockSpy.mockClear();
    act(() => {
      updatePreferences({ sound: { categories: { optimization: false } } });
    });
    await user.click(runBtn!);
    expect(unlockSpy).not.toHaveBeenCalled();
    expect(startSpy).toHaveBeenCalledTimes(2);
  });

  it("plays distinct target-reached chime for sampled holdout-confirmed and exact target-reached runs, and falls back to holdout chime otherwise", async () => {
    const targetSpy = vi
      .spyOn(evolutionTimeline, "playTargetReachedChime")
      .mockImplementation(() => undefined);
    const holdoutSpy = vi
      .spyOn(evolutionTimeline, "playHoldoutVerifiedChime")
      .mockImplementation(() => undefined);

    updatePreferences({
      sound: { enabled: true, categories: { optimization: true } },
    });

    async function runWithReport(params: {
      readonly method: "sampled" | "exact";
      readonly holdoutVerified: boolean;
      readonly stopReason: "target-reached" | "user-stopped";
    }) {
      const { draft, unmount } = renderOptimize(
        decodeLinesDraft(orchardFreeSpins),
      );
      const original = draft.revision.get().value;
      const identity = await fitIdentity(original);
      const trainMetrics = {
        rounds: 256,
        hits: 90,
        totalUnits: String(256 * 960_000),
        distinctPayouts: 12,
      };
      const holdoutMetrics = {
        rounds: 16_384,
        hits: 5_734,
        totalUnits: String(16_384 * 960_000),
        distinctPayouts: 12,
      };

      vi.stubGlobal(
        "fetch",
        vi.fn((path: string, init?: RequestInit) => {
          if (path === "/api/generation/jobs") {
            const body =
              typeof init?.body === "string"
                ? (JSON.parse(init.body) as { id?: string })
                : {};
            return Promise.resolve(
              Response.json({
                id: body.id ?? "ga-chime-test",
                snapshotHash: identity.mathHash,
                seedCount: 3,
                cursor: 0,
                state: "queued",
                failure: null,
              }),
            );
          }
          if (path.includes("/progress")) {
            const jobId = path.split("/")[4] ?? "ga-chime-test";
            return Promise.resolve(
              Response.json({
                version: 2,
                driver: "lines-optimizer-v2",
                id: jobId,
                state: "succeeded",
                failure: null,
                phase: "complete",
                snapshotHash: identity.mathHash,
                targetHash: identity.targetHash,
                cursor: 3,
                seedCount: 3,
                since: 0,
                method: params.method,
                trainingRounds: 256,
                holdoutRounds: params.holdoutVerified ? 16_384 : 0,
                totalGenerations: 1,
                generationsCompleted: 1,
                holdoutSteps: 1,
                populationSize: 16,
                totalEvaluated: 16,
                uniqueEvaluated: 12,
                baselineTrainingMetrics: trainMetrics,
                rejections: {},
                generations: [],
              }),
            );
          }
          if (path.endsWith("/result")) {
            return Promise.resolve(
              Response.json({
                version: 2,
                driver: "lines-optimizer-v2",
                snapshotHash: identity.mathHash,
                targetHash: identity.targetHash,
                method: params.method,
                trainingRounds: 256,
                holdoutRounds: params.holdoutVerified ? 16_384 : 0,
                ...(params.stopReason === "target-reached" &&
                params.holdoutVerified
                  ? { confirmRounds: 64_000 }
                  : {}),
                totalGenerations: 1,
                generationsCompleted: 1,
                populationSize: 16,
                eligibleEdits: 10,
                priority: fitPresets.rtp.weights,
                totalEvaluated: 16,
                uniqueEvaluated: 12,
                holdoutVerified: params.holdoutVerified,
                stopReason: params.stopReason,
                baselineMetrics: params.holdoutVerified
                  ? holdoutMetrics
                  : trainMetrics,
                baselineTrainingMetrics: trainMetrics,
                ranked: [
                  {
                    snapshotHash: identity.mathHash,
                    genome: {
                      awards: [],
                      reelCounts: [],
                      baseWeights: [],
                      featureWeights: [],
                      stripArrangements: [],
                    },
                    edits: {
                      awards: [],
                      counts: [],
                      baseWeights: [],
                      featureWeights: [],
                      stripArrangements: [],
                    },
                    editCount: 0,
                    firstGeneration: 0,
                    origin: "baseline",
                    trainingMetrics: trainMetrics,
                    ...(params.holdoutVerified
                      ? {
                          holdoutMetrics,
                          holdoutConfidence: {
                            rtpLowPpm: 950_000,
                            rtpHighPpm: 970_000,
                            rtpSePpm: 5_000,
                            hitLowPpm: 340_000,
                            hitHighPpm: 360_000,
                          },
                          holdoutLoss: { numerator: "1", denominator: "50" },
                        }
                      : {}),
                    trainingLoss: { numerator: "1", denominator: "50" },
                  },
                ],
                rejections: {},
                generations: [],
              }),
            );
          }
          return Promise.reject(new Error(`Unexpected path: ${path}`));
        }),
      );

      const session = fitSession(draft);
      session.setGeneticConfig(geneticPresets.quick);
      await act(async () => {
        await session.start("test", { sampleSeed: Array<number>(32).fill(7) });
      });
      expect(session.geneticState.get().kind).toBe("report");
      unmount();
    }

    // 1. Sampled + holdoutVerified + target-reached -> target-reached chime
    await runWithReport({
      method: "sampled",
      holdoutVerified: true,
      stopReason: "target-reached",
    });
    expect(targetSpy).toHaveBeenCalledTimes(1);
    expect(targetSpy).toHaveBeenLastCalledWith(true);
    expect(holdoutSpy).not.toHaveBeenCalled();

    // 2. Exact + holdoutVerified: false + target-reached -> target-reached chime
    targetSpy.mockClear();
    holdoutSpy.mockClear();
    await runWithReport({
      method: "exact",
      holdoutVerified: false,
      stopReason: "target-reached",
    });
    expect(targetSpy).toHaveBeenCalledTimes(1);
    expect(targetSpy).toHaveBeenLastCalledWith(true);
    expect(holdoutSpy).not.toHaveBeenCalled();

    // 3. Sampled + holdoutVerified + user-stopped -> holdout-verified chime
    targetSpy.mockClear();
    holdoutSpy.mockClear();
    await runWithReport({
      method: "sampled",
      holdoutVerified: true,
      stopReason: "user-stopped",
    });
    expect(holdoutSpy).toHaveBeenCalledTimes(1);
    expect(holdoutSpy).toHaveBeenLastCalledWith(true);
    expect(targetSpy).not.toHaveBeenCalled();
  });
});
