import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  StageInspectorHostProvider,
  StageInspectorPortalHosts,
  StageInspectorScopeProvider,
  useStageInspectorHost,
} from "../stage-kit/inspector-slot";
import { analyzeActionState } from "../model/analyze-actions";
import { createStudioDraft } from "../model/draft";
import { decodeLinesDraft } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import { resetPreferences, updatePreferences } from "../preferences/store";
import { readBreakdown } from "./breakdown";
import {
  BreakdownInspector,
  BreakdownView,
  type BreakdownInspectorState,
  type BreakdownSelectionState,
} from "./breakdown-view";
import { decodeAnalysis } from "./evidence";
import { CheckpointLinePlot } from "./sampling-view";
import { AnalysisReport } from "./view";

const identity = { inputDigest: "a".repeat(64), resultDigest: "b".repeat(64) };
const snapshotHash = "c".repeat(64);
const planHash = "d".repeat(64);
const runHash = "e".repeat(64);
const cap = "4000000";
const one = { numerator: "1", denominator: "1" };
const zero = { numerator: "0", denominator: "1" };
const four = { numerator: "4", denominator: "1" };
const input = {
  digest: identity.inputDigest,
  data: {
    driver: "lines-generation-v1",
    snapshotHash,
    planHash,
    runHash,
    seedBudget: 5,
    maxRetained: 5,
    plan: { cap },
  },
};
const target = { payout: cap, probability: one };
const result = {
  digest: identity.resultDigest,
  data: {
    version: 1,
    driver: "lines-generation-v1",
    snapshotHash,
    allocation: {
      version: 1,
      identity: { mathHash: snapshotHash, cap },
      exacts: [target],
      rtp: four,
      hitRate: one,
    },
    pool: {
      planHash,
      runHash,
      searched: 5,
      seedBudget: 5,
      buckets: [
        {
          ...target,
          conditionalShare: one,
          missingStatus: null,
          outcomes: [{ payout: cap, ordinal: 2 }],
        },
      ],
      assignedRtp: four,
      assignedHitRate: one,
      missingProbability: zero,
      shortfalls: [],
    },
  },
};
const natural = {
  version: 1,
  ...identity,
  snapshotHash,
  cap,
  distribution: {
    method: "enumerated",
    combinations: "4",
    counts: { "0": 3, [cap]: 1 },
    uncappedMaximum: "6000000",
  },
};

function claim(numerator: bigint, denominator: bigint) {
  return {
    numerator: numerator.toString(),
    denominator: denominator.toString(),
  };
}

describe("breakdown evidence", () => {
  const analysis = decodeAnalysis(identity, input, result, natural);
  const selection = { owner: "test", run: { id: "f".repeat(32), ...identity } };
  const event = { ordinal: 2, sequence: 8 };
  const awardKey = { mode: ["base"], rule: null, line: "middle", symbol: "A" };
  const report = {
    coverage: one,
    missing: zero,
    unexamined: zero,
    unexaminedRtp: zero,
    creditedRtp: four,
    seeds: 1,
    grids: 1,
    patterns: 1,
    awards: [[awardKey, { rtp: four, events: [event] }]],
    tags: [],
    features: [],
    experiences: [
      { fingerprint: "f".repeat(64), chance: one, events: [event] },
    ],
  };
  const decode = (breakdown: unknown) =>
    readBreakdown(
      { version: 1, ...identity, payout: cap, breakdown },
      selection,
      analysis,
      cap,
    );
  const two = claim(2n, 1n);
  const halfCredit = { rtp: two, events: [event] };

  it("keeps the weight of an unexamined experience without offering an invented event", () => {
    expect(
      decode({
        ...report,
        unexamined: one,
        unexaminedRtp: four,
        awards: [],
        experiences: [
          {
            ...report.experiences[0],
            events: [{ ordinal: 2, sequence: null }],
          },
        ],
      }).experiences[0]?.events[0],
    ).toEqual({ ordinal: 2, sequence: null });
  });

  it.each([
    [
      "unexamined RTP without unexamined probability",
      {
        unexaminedRtp: two,
        awards: [[awardKey, halfCredit]],
      },
    ],
    [
      "duplicate exclusive award keys that still sum to credited RTP",
      {
        awards: [
          [awardKey, halfCredit],
          [awardKey, halfCredit],
        ],
      },
    ],
    [
      "an unknown diagnostic tag",
      {
        tags: [["Unrecognized tag", halfCredit]],
      },
    ],
    [
      "fewer visits than entry probability",
      {
        features: [
          [
            ["base", "free-spins"],
            {
              entryProbability: one,
              visitsPerRound: claim(1n, 2n),
              retriggersPerRound: zero,
              rtp: zero,
              entries: [event],
              retriggers: [],
            },
          ],
        ],
      },
    ],
  ])("rejects %s", (_description, fields) => {
    expect(() => decode(report)).not.toThrow();
    expect(() => decode({ ...report, ...fields })).toThrow();
  });
});

describe("analysis evidence", () => {
  it("keeps the exclusion's full natural distribution and rejects missing or swapped policies", () => {
    const policy = { version: 1, kind: "pool-exclusion" };
    const raw = ((1n << 64n) * 2n - 2n).toString();
    const optedInput = {
      ...input,
      data: {
        ...input.data,
        snapshot: ["emotiona-maximum-return-math", [], policy],
      },
    };
    const pool = {
      ...result.data.pool,
      buckets: [
        {
          ...result.data.pool.buckets[0],
          outcomes: [{ payout: cap, ordinal: 2, rawAward: cap }],
        },
      ],
      maximumReturn: {
        policy,
        atOrAboveLimit: 2,
        overLimit: 1,
        clipped: 0,
        excluded: 1,
        rawMaximum: raw,
        creditedMaximum: raw,
      },
    };
    const optedResult = { ...result, data: { ...result.data, pool } };
    const optedNatural = {
      ...natural,
      maximumReturnPolicy: policy,
      distribution: {
        ...natural.distribution,
        counts: { "0": 2, [cap]: 1, [raw]: 1 },
        uncappedMaximum: raw,
      },
    };
    const analysis = decodeAnalysis(
      identity,
      optedInput,
      optedResult,
      optedNatural,
    );
    expect(analysis).toMatchObject({
      natural: { summary: { maximum: BigInt(raw) } },
      final: { maximum: 4_000_000n },
      maximumReturn: {
        rawMaximum: BigInt(raw),
        creditedMaximum: BigInt(raw),
        excluded: 1,
      },
    });
    expect(() =>
      decodeAnalysis(identity, optedInput, optedResult, natural),
    ).toThrow();
    expect(() =>
      decodeAnalysis(identity, input, result, optedNatural),
    ).toThrow();
    expect(() =>
      decodeAnalysis(identity, optedInput, optedResult, {
        ...optedNatural,
        maximumReturnPolicy: { version: 2, kind: policy.kind },
      }),
    ).toThrow();
    expect(() =>
      decodeAnalysis(identity, optedInput, optedResult, {
        ...optedNatural,
        maximumReturnPolicy: { ...policy, kind: "natural-limit" },
      }),
    ).toThrow();
    expect(() =>
      decodeAnalysis(
        identity,
        optedInput,
        {
          ...optedResult,
          data: {
            ...optedResult.data,
            pool: {
              ...pool,
              maximumReturn: { ...pool.maximumReturn, excluded: 0 },
            },
          },
        },
        optedNatural,
      ),
    ).toThrow();
  });
  it.each([false, true])(
    "recomputes fitted residual shares with pins=%s",
    (pinned) => {
      const pattern = "1".repeat(64);
      const otherPattern = "2".repeat(64);
      const different = "3".repeat(64);
      const outcomes = [2, 3, 4].map((ordinal) => ({
        payout: cap,
        ordinal,
        patternHash: ordinal === 2 ? pattern : otherPattern,
        gridHash: ordinal === 4 ? different : pattern,
        experienceHash: ordinal === 4 ? different : pattern,
      }));
      // Experiences include the credited pattern.
      outcomes[1] = { ...outcomes[1]!, experienceHash: otherPattern };
      const preferences = {
        priorities: { stacks: 1 },
        experienceMinima: { [different]: 3000 },
      };
      const diversityFits = {
        [cap]: {
          preferences,
          units: pinned
            ? { "3": 250_000, "4": 750_000 }
            : { "2": 500_000, "3": 125_000, "4": 375_000 },
        },
      };
      const weightPins = pinned ? { [cap]: { [pattern]: 5000 } } : undefined;
      const fittedInput = {
        ...input,
        data: { ...input.data, diversityFits, weightPins },
      };
      const seedShares = {
        "2": claim(1n, 2n),
        "3": claim(1n, 8n),
        "4": claim(3n, 8n),
      };
      const bucket = {
        ...target,
        missingStatus: null,
        conditionalShare: null,
        outcomes,
        seedShares,
      };
      const fittedResult = {
        ...result,
        data: {
          ...result.data,
          diversityFits,
          weightPins,
          pool: { ...result.data.pool, buckets: [bucket] },
        },
      };
      expect(
        decodeAnalysis(identity, fittedInput, fittedResult, natural).final.rtp,
      ).toEqual({
        numerator: 4n,
        denominator: 1n,
      });
      for (const bad of [
        { ...seedShares, "4": claim(1n, 4n) },
        { "1": seedShares["2"], "3": seedShares["3"], "4": seedShares["4"] },
      ]) {
        const changed = {
          ...fittedResult,
          data: {
            ...fittedResult.data,
            pool: {
              ...fittedResult.data.pool,
              buckets: [{ ...bucket, seedShares: bad }],
            },
          },
        };
        expect(() =>
          decodeAnalysis(identity, fittedInput, changed, natural),
        ).toThrow();
      }
    },
  );

  it("rejects mixed artifacts and stale natural evidence", () => {
    expect(() =>
      decodeAnalysis(identity, { ...input, digest: runHash }, result, natural),
    ).toThrow();
    expect(() =>
      decodeAnalysis(identity, input, { ...result, digest: planHash }, natural),
    ).toThrow();
    expect(() =>
      decodeAnalysis(identity, input, result, {
        ...natural,
        resultDigest: planHash,
      }),
    ).toThrow();
    expect(() =>
      decodeAnalysis(
        identity,
        input,
        { ...result, data: { ...result.data, snapshotHash: runHash } },
        natural,
      ),
    ).toThrow();
  });

  it("rejects a retained outcome against a different payout", () => {
    const pool = {
      ...result.data.pool,
      buckets: [
        {
          ...result.data.pool.buckets[0],
          outcomes: [{ payout: "0", ordinal: 2 }],
        },
      ],
    };
    expect(() =>
      decodeAnalysis(
        identity,
        input,
        { ...result, data: { ...result.data, pool } },
        natural,
      ),
    ).toThrow();
  });

  it("preserves a 16,384-bit denominator and the extra digits in RTP", () => {
    const denominator = 1n << 16_383n;
    const maximum = 18_446_744_073_709_551_613n;
    const payout = maximum.toString();
    const hitRate = claim(denominator - 1n, denominator);
    const rtp = claim((denominator - 1n) * maximum, denominator * 1_000_000n);
    const exacts = [
      { payout: "0", probability: claim(1n, denominator) },
      { payout, probability: hitRate },
    ];
    const allocation = {
      ...result.data.allocation,
      identity: { mathHash: snapshotHash, cap: payout },
      rtp,
      hitRate,
      exacts,
    };
    const pool = {
      ...result.data.pool,
      assignedRtp: rtp,
      assignedHitRate: hitRate,
      buckets: exacts.map((row, ordinal) => ({
        ...row,
        conditionalShare: one,
        missingStatus: null,
        outcomes: [{ ordinal, payout: row.payout }],
      })),
    };
    const analysis = decodeAnalysis(
      identity,
      { ...input, data: { ...input.data, plan: { cap: payout } } },
      { ...result, data: { ...result.data, allocation, pool } },
      {
        ...natural,
        cap: payout,
        distribution: { method: "unsupported", evaluatorVersion: 5 },
      },
    );
    expect(analysis.final.rtp).toEqual({
      numerator: (denominator - 1n) * maximum,
      denominator: denominator * 1_000_000n,
    });
    expect(analysis.final.skew).toMatchObject({ exponent: 2465 });
    expect(analysis.natural).toEqual({
      method: "unsupported",
      evaluatorVersion: 5,
    });
  });

  it("rejects oversized weights, coprime weight sets and excess mass", () => {
    const d = 1n << 16_382n;
    const e = d - 1n;
    const withWeights = (probabilities: (typeof one)[]) => ({
      ...result,
      data: {
        ...result.data,
        allocation: {
          ...result.data.allocation,
          exacts: probabilities.map((probability, payout) => ({
            payout: payout.toString(),
            probability,
          })),
        },
      },
    });
    const invalid = /selected run evidence is invalid/u;
    expect(() =>
      decodeAnalysis(
        identity,
        input,
        withWeights([claim(1n, 1n << 16_384n)]),
        natural,
      ),
    ).toThrow(invalid);
    expect(() =>
      decodeAnalysis(
        identity,
        input,
        withWeights([{ numerator: "1", denominator: "9".repeat(4934) }]),
        natural,
      ),
    ).toThrow(invalid);
    // Each pair sums to 1/2, but their combined LCM exceeds the sampler budget.
    expect(() =>
      decodeAnalysis(
        identity,
        input,
        withWeights([
          claim(1n, d * 2n),
          claim(d - 1n, d * 2n),
          claim(1n, e * 2n),
          claim((e - 1n) / 2n, e),
        ]),
        natural,
      ),
    ).toThrow(invalid);
    expect(() =>
      decodeAnalysis(identity, input, withWeights([one, one]), natural),
    ).toThrow(invalid);
    expect(() =>
      decodeAnalysis(identity, input, result, {
        ...natural,
        distribution: { ...natural.distribution, counts: { "0": 4, [cap]: 1 } },
      }),
    ).toThrow(invalid);
  });

  it("does not use biased retained seeds for natural odds", () => {
    const analysis = decodeAnalysis(identity, input, result, natural);
    expect(analysis.final.rtp).toEqual({ numerator: 4n, denominator: 1n });
    expect(analysis.final.hit).toEqual({ numerator: 1n, denominator: 1n });
    expect(analysis.natural).toMatchObject({
      method: "enumerated",
      uncappedMaximum: 6_000_000n,
      summary: {
        rtp: { numerator: 1n, denominator: 1n },
        hit: { numerator: 1n, denominator: 4n },
      },
    });
    const bounded = decodeAnalysis(identity, input, result, {
      ...natural,
      distribution: { method: "unavailable", combinations: "4", limit: 1 },
    });
    expect(bounded.natural).toEqual({
      method: "unavailable",
      combinations: 4n,
      limit: 1,
    });
  });

  it("counts unclassified attempts only in search progress", () => {
    const withAttempts = (unclassifiedAttempts: number) => ({
      ...result,
      data: {
        ...result.data,
        pool: { ...result.data.pool, unclassifiedAttempts },
      },
    });
    const ordinary = decodeAnalysis(identity, input, result, natural);
    const analysis = decodeAnalysis(identity, input, withAttempts(4), natural);
    expect(analysis).toMatchObject({
      unclassifiedAttempts: 4,
      searched: 5,
      retained: 1,
      final: ordinary.final,
      natural: ordinary.natural,
    });
    expect(() =>
      decodeAnalysis(identity, input, withAttempts(5), natural),
    ).toThrow(/selected run evidence is invalid/u);
  });

  it("displays unknown natural limits for an unsupported evaluator inside Run details", async () => {
    const user = userEvent.setup();
    const analysis = decodeAnalysis(identity, input, result, {
      ...natural,
      distribution: { method: "unsupported", evaluatorVersion: 5 },
    });
    render(<AnalysisReport analysis={analysis} runId="selected-id" />);
    expect(
      screen.getByText("400%", { exact: true, selector: ".analysis-kpis *" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Run details" }));
    const found = screen.getAllByText(
      /complete-round enumeration is unavailable/iu,
    );
    // Once in Run details and once in the Payout ranges footer.
    expect(found).toHaveLength(2);
    for (const line of found) expect(line).toBeVisible();
    expect(screen.queryByText(/exact enumeration of/iu)).toBeNull();
  });

  it("formats overview KPI cards with High precision and restores exact defaults", () => {
    const analysis = decodeAnalysis(identity, input, result, natural);
    window.localStorage.clear();
    resetPreferences();
    try {
      render(<AnalysisReport analysis={analysis} runId="selected-id" />);
      expect(
        screen.getByText("400%", { exact: true, selector: ".analysis-kpis *" }),
      ).toBeVisible();
      const stdDev = () =>
        screen.getByText("Std. deviation").nextElementSibling?.firstElementChild
          ?.textContent;
      const standardStdDev = stdDev();
      expect(standardStdDev).toMatch(/×$/u);
      act(() => {
        updatePreferences({ display: { precision: "high" } });
      });
      expect(
        screen.getByText("400.0000%", {
          exact: true,
          selector: ".analysis-kpis *",
        }),
      ).toBeVisible();
      expect(stdDev()).toMatch(/^\d+\.\d{4}×$/u);
      expect(Number(stdDev()?.slice(0, -1))).toBeCloseTo(
        Number(standardStdDev?.replace(/[×,]/gu, "")),
        3,
      );
      act(() => {
        resetPreferences();
      });
      expect(
        screen.getByText("400%", { exact: true, selector: ".analysis-kpis *" }),
      ).toBeVisible();
      expect(stdDev()).toBe(standardStdDev);
    } finally {
      window.localStorage.clear();
      resetPreferences();
    }
  });

  it("uses the same known values in the exact-payout chart and rows", async () => {
    const user = userEvent.setup();
    render(
      <AnalysisReport
        analysis={decodeAnalysis(identity, input, result, natural)}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Distribution" }));
    const chart = screen.getByRole("group", { name: "Exact payouts chart" });
    const bar = within(chart).getByRole("button", { name: "4× payout" });
    const zeroBar = within(chart).getByRole("button", { name: "0× payout" });
    const plannedMarker = '[data-series="Planned"]';
    expect(zeroBar).toHaveAccessibleDescription(
      "Natural Chance, 75% Planned Chance, 0% Final Chance, 0%",
    );
    expect(zeroBar.querySelector(plannedMarker)).toBeNull();
    expect(bar.querySelector(plannedMarker)).toBeInTheDocument();
    await user.click(zeroBar);
    const zeroRow = screen.getByRole("button", { name: "Inspect 0× return" });
    expect(zeroRow).toHaveAccessibleDescription(
      "Natural Chance, 75% Planned Chance, 0% Final Chance, 0%",
    );
    await user.click(screen.getByRole("button", { name: /^RTP$/u }));
    expect(zeroBar).toHaveAccessibleDescription(
      "Natural RTP contribution, 0 pp Planned RTP contribution, 0 pp Final RTP contribution, 0 pp",
    );
    expect(zeroBar.querySelector(plannedMarker)).toBeNull();
    expect(zeroRow).toHaveAccessibleDescription(
      "Natural RTP contribution, 0 pp Planned RTP contribution, 0 pp Final RTP contribution, 0 pp",
    );
    await user.click(bar);
    const row = screen.getByRole("button", { name: "Inspect 4× return" });
    for (const [measure, description] of [
      ["Chance", "Natural Chance, 25% Planned Chance, 100% Final Chance, 100%"],
      [
        "RTP",
        "Natural RTP contribution, 100 pp Planned RTP contribution, 400 pp Final RTP contribution, 400 pp",
      ],
      [
        "Variance",
        "Natural Variance share, 75% Planned Variance share, unavailable Final Variance share, unavailable",
      ],
    ] as const) {
      await user.click(screen.getByRole("button", { name: measure }));
      expect(bar).toHaveAccessibleDescription(description);
      expect(row).toHaveAccessibleDescription(description);
    }
  });

  it("portals a single Range inspector, opens it on range/payout taps, and preserves selection across views", async () => {
    const user = userEvent.setup();
    const openInspector = vi.fn();

    function InspectorHost({ children }: { children: ReactNode }) {
      const { store, metadataByStage, setStageHost } =
        useStageInspectorHost(openInspector);
      const title = metadataByStage.analyze?.title ?? "Inspector";
      return (
        <StageInspectorHostProvider store={store}>
          <StageInspectorScopeProvider
            stageId="analyze"
            active
            openInspector={openInspector}
          >
            {children}
            <aside aria-label={title}>
              <StageInspectorPortalHosts
                stages={["analyze"]}
                activeStage="analyze"
                available
                setStageHost={setStageHost}
              />
            </aside>
          </StageInspectorScopeProvider>
        </StageInspectorHostProvider>
      );
    }

    render(
      <InspectorHost>
        <AnalysisReport
          analysis={decodeAnalysis(identity, input, result, natural)}
          runId="selected-id"
        />
      </InspectorHost>,
    );
    expect(screen.getAllByRole("complementary")).toHaveLength(1);
    const nav = screen.getByRole("navigation", { name: "Analysis views" });
    expect(
      within(nav).getByRole("button", { name: "Sessions" }),
    ).toBeDisabled();
    const inspector = screen.getByRole("complementary", {
      name: "Range inspector",
    });
    expect(inspector).toHaveTextContent("0× per paid round");

    await user.click(screen.getByRole("button", { name: "Payout range 1–5×" }));
    expect(openInspector).toHaveBeenCalledTimes(1);
    expect(inspector).toHaveTextContent("1–5× per paid round");
    expect(inspector).toHaveTextContent("Largest weight100% of range");

    await user.click(
      within(inspector).getByRole("button", { name: "All payouts →" }),
    );
    await user.click(screen.getByRole("button", { name: /^RTP$/u }));
    const range = screen.getByRole("button", { name: "Payout range 1–5×" });
    expect(range).toHaveAccessibleDescription(
      "Natural RTP contribution, 100 pp Planned RTP contribution, 400 pp Final RTP contribution, 400 pp",
    );
    const exacts = screen.getByRole("rowgroup", {
      name: "Exact returns in 1–5×",
    });
    await user.click(
      within(exacts).getByRole("button", { name: "Inspect 4× return" }),
    );
    expect(openInspector).toHaveBeenCalledTimes(2);
    expect(inspector).toHaveTextContent("4× per paid round");
    await user.click(screen.getByRole("button", { name: "Chance" }));
    expect(within(inspector).getByText("25%")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Variance$/u }));
    expect(within(inspector).getByText("75%")).toBeInTheDocument();
    await user.click(
      within(inspector).getByRole("button", { name: "Overview" }),
    );
    expect(inspector).toHaveTextContent("4× per paid round");
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("mounts the empty Range inspector prompt before a run loads", () => {
    const openInspector = vi.fn();

    function EmptyHost() {
      const { store, metadataByStage, setStageHost } =
        useStageInspectorHost(openInspector);
      const title = metadataByStage.analyze?.title ?? "Inspector";
      return (
        <StageInspectorHostProvider store={store}>
          <StageInspectorScopeProvider
            stageId="analyze"
            active
            openInspector={openInspector}
          >
            <AnalysisReport empty={<p>Choose a run</p>} />
            <aside aria-label={title}>
              <StageInspectorPortalHosts
                stages={["analyze"]}
                activeStage="analyze"
                available
                setStageHost={setStageHost}
              />
            </aside>
          </StageInspectorScopeProvider>
        </StageInspectorHostProvider>
      );
    }

    render(<EmptyHost />);
    const inspector = screen.getByRole("complementary", {
      name: "Range inspector",
    });
    expect(inspector).toHaveTextContent(/choose a generation result/iu);
  });

  it("decodes 500k-budget analysis and breakdown references at ordinal 499,999", () => {
    const scaledInput = {
      ...input,
      data: { ...input.data, seedBudget: 500_000, maxRetained: 10_000 },
    };
    const scaledResult = {
      ...result,
      data: {
        ...result.data,
        pool: {
          ...result.data.pool,
          searched: 500_000,
          seedBudget: 500_000,
          buckets: [
            {
              ...target,
              conditionalShare: one,
              missingStatus: null,
              outcomes: [{ payout: cap, ordinal: 499_999 }],
            },
          ],
        },
      },
    };
    const scaled = decodeAnalysis(identity, scaledInput, scaledResult, natural);
    expect(scaled.searched).toBe(500_000);
    expect(scaled.outcomesByOrdinal.has(499_999)).toBe(true);
    const largeEvent = { ordinal: 499_999, sequence: 8 };
    const decodedBreakdown = readBreakdown(
      {
        version: 1,
        ...identity,
        payout: cap,
        breakdown: {
          coverage: one,
          missing: zero,
          unexamined: zero,
          unexaminedRtp: zero,
          creditedRtp: four,
          seeds: 1,
          grids: 1,
          patterns: 1,
          awards: [
            [
              { mode: ["base"], rule: null, line: "middle", symbol: "A" },
              { rtp: four, events: [largeEvent] },
            ],
          ],
          tags: [],
          features: [],
          experiences: [
            { fingerprint: "f".repeat(64), chance: one, events: [largeEvent] },
          ],
        },
      },
      { owner: "test", run: { id: "f".repeat(32), ...identity } },
      scaled,
      cap,
    );
    expect(decodedBreakdown.seeds).toBe(1);
  });

  it("registers narrow inspector width and renders the Convergence confidence polygon plot", () => {
    const openInspector = vi.fn();
    let registeredWidth: string | undefined;

    function NarrowHost() {
      const { store, metadataByStage, setStageHost } =
        useStageInspectorHost(openInspector);
      registeredWidth = metadataByStage.analyze?.width;
      return (
        <StageInspectorHostProvider store={store}>
          <StageInspectorScopeProvider
            stageId="analyze"
            active
            openInspector={openInspector}
          >
            <AnalysisReport
              analysis={decodeAnalysis(identity, input, result, natural)}
              runId="selected-id"
            />
            <aside aria-label={metadataByStage.analyze?.title ?? "Inspector"}>
              <StageInspectorPortalHosts
                stages={["analyze"]}
                activeStage="analyze"
                available
                setStageHost={setStageHost}
              />
            </aside>
          </StageInspectorScopeProvider>
        </StageInspectorHostProvider>
      );
    }

    render(<NarrowHost />);
    expect(registeredWidth).toBe("narrow");

    const { container } = render(
      <CheckpointLinePlot
        label="Convergence plot"
        points={[
          { label: "100", value: 94.1, lower: 91.5, upper: 96.7 },
          { label: "500", value: 94.6, lower: 93.4, upper: 95.8 },
          { label: "1k", value: 94.8, lower: 94.0, upper: 95.6 },
        ]}
        reference={94.82}
        cursor={1}
      />,
    );
    const polygon = container.querySelector("polygon.analysis-plot-band");
    expect(polygon).not.toBeNull();
    expect(polygon?.getAttribute("fill")).toBe("var(--color-foreground)");
    expect(container.querySelector("path.analysis-plot-target")).not.toBeNull();
    expect(container.querySelectorAll("circle.analysis-plot-dot")).toHaveLength(
      3,
    );
    const activeDot = container.querySelector(
      "circle.analysis-plot-dot-active",
    );
    expect(activeDot?.getAttribute("r")).toBe("6");
    expect(activeDot?.getAttribute("fill")).toBe("var(--color-foreground)");
  });

  it("renders Hold & Spin attribution (counter resets distinct from retriggers, deferred locked coins, and full-grid bonus) in Analyze Features view", async () => {
    const hsDigest = "a".repeat(64);
    const hsRunId = "f".repeat(32);
    const hsTwo = claim(2n, 1n);
    const hsEvent = { ordinal: 2, sequence: 8 };
    const hsAnalysis = decodeAnalysis(identity, input, result, natural);
    const hsSelection = {
      owner: "test",
      run: { id: hsRunId, ...identity },
    };
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation((inputUrl) => {
        const url =
          typeof inputUrl === "string"
            ? inputUrl
            : inputUrl instanceof URL
              ? inputUrl.href
              : inputUrl.url;
        if (url.includes("/api/auth/me")) {
          return Promise.resolve(
            new Response(JSON.stringify({ username: "test", role: "member" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              version: 1,
              inputDigest: hsDigest,
              resultDigest: "b".repeat(64),
              payout: null,
              breakdown: {
                coverage: one,
                missing: zero,
                unexamined: zero,
                unexaminedRtp: zero,
                creditedRtp: four,
                seeds: 1,
                grids: 1,
                patterns: 1,
                awards: [
                  [
                    {
                      mode: ["base", "hold-spin"],
                      rule: "full-grid-bonus",
                      line: null,
                      symbol: null,
                    },
                    { rtp: hsTwo, events: [hsEvent] },
                  ],
                  [
                    {
                      mode: ["base", "hold-spin"],
                      rule: "lock-coins",
                      line: null,
                      symbol: "bell",
                    },
                    { rtp: hsTwo, events: [hsEvent] },
                  ],
                ],
                tags: [],
                features: [
                  [
                    ["base", "hold-spin"],
                    {
                      entryProbability: one,
                      visitsPerRound: one,
                      retriggersPerRound: zero,
                      resetsPerRound: hsTwo,
                      rtp: four,
                      entries: [hsEvent],
                      retriggers: [],
                      resets: [hsEvent],
                    },
                  ],
                ],
                experiences: [
                  {
                    fingerprint: "f".repeat(64),
                    chance: one,
                    events: [hsEvent],
                  },
                ],
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      });

    try {
      const openInspector = vi.fn();
      function Host() {
        const { store } = useStageInspectorHost(openInspector);
        const [inspector, setInspector] =
          useState<BreakdownInspectorState | null>(null);
        const [selected, setSelected] = useState<BreakdownSelectionState>({
          dimension: "symbols",
          selectedSymbol: null,
          selectedLine: null,
          selectedFeature: null,
          selectedPoolRange: 0,
          reference: undefined,
        });
        return (
          <StageInspectorHostProvider store={store}>
            <StageInspectorScopeProvider
              stageId="analyze"
              active
              openInspector={openInspector}
            >
              <BreakdownView
                view="Features"
                analysis={hsAnalysis}
                selection={hsSelection}
                draft={undefined}
                payout=""
                selectPayout={vi.fn()}
                breakdownSelection={selected}
                onBreakdownSelectionChange={setSelected}
                onInspectorStateChange={setInspector}
              />
              <BreakdownInspector
                state={inspector}
                analysis={hsAnalysis}
                selection={hsSelection}
                draft={undefined}
                onDimensionChange={vi.fn()}
                onClearEvent={vi.fn()}
                onOpenCompare={vi.fn()}
                onInspectPayouts={vi.fn()}
              />
            </StageInspectorScopeProvider>
          </StageInspectorHostProvider>
        );
      }

      render(<Host />);
      await userEvent.click(
        await screen.findByRole("button", { name: /^Hold & Spin/u }),
      );
      expect(openInspector).toHaveBeenCalledOnce();
      expect(
        (await screen.findByText("Counter resets per round")).parentElement,
      ).toHaveTextContent("2.00");
      expect(
        screen.getByText("Deferred locked coins").parentElement,
      ).toHaveTextContent("200.00");
      expect(
        screen.getByText("Full-grid bonus").parentElement,
      ).toHaveTextContent("200.00");
      expect(
        screen.getByRole("button", { name: /Inspect respin reset event/i }),
      ).toBeInTheDocument();
      expect(
        screen.queryByText("Retriggers per round"),
      ).not.toBeInTheDocument();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("uses a 100× Buy Bonus cost for RTP and ranges while labelling exact payouts in base wagers", async () => {
    const buyWager = 100_000_000n;
    const buyWagerMode = {
      kind: "buy-bonus" as const,
      id: "buy-free-spins",
      cost: buyWager.toString(),
      featureModeId: "free-spins",
    };
    const buySnapshot = [
      "emotiona-composed-math",
      8,
      1,
      { reels: 5, rows: 3 },
      null,
      [
        "base",
        ["A", "SCAT"],
        {
          independentWeights: [
            ["A", 10],
            ["SCAT", 1],
          ],
        },
        [],
        [],
        {
          between: "sum",
          stack: "highest",
          wilds: [],
          multipliers: [],
          rules: [],
        },
        null,
      ],
      [["free-spins", {}]],
      [
        {
          modeId: "free-spins",
          priority: 1,
          trigger: {
            symbolId: "SCAT",
            from: ["base"],
            entryThreshold: 3,
            timing: "initial",
          },
          behavior: {
            kind: "additive",
            initialSpins: 8,
            retriggerThreshold: 3,
            retriggerSpins: 4,
            multiplier: {
              initial: 1,
              increment: 0,
              stepOn: "spin",
              resetPerSpin: false,
              multiplyCoins: false,
            },
          },
        },
      ],
      buyWagerMode,
    ];
    // 50% at 50× base (50_000_000) + 50% at 142× base (142_000_000) => E[payout] = 96× base => 96% RTP (24/25) at 100× cost!
    const { inputDigest, resultDigest } = identity;
    const buyInput = {
      driver: "lines-generation-v1",
      snapshot: buySnapshot,
      snapshotHash,
      planHash,
      runHash,
      plan: { cap: "5000000000" },
      seedBudget: 20,
      maxRetained: 20,
    };
    const buyResult = {
      driver: "lines-generation-v1",
      version: 1,
      snapshotHash,
      allocation: {
        version: 1,
        identity: { mathHash: snapshotHash, cap: "5000000000" },
        rtp: { numerator: "24", denominator: "25" },
        hitRate: { numerator: "1", denominator: "1" },
        exacts: [
          {
            payout: "50000000",
            probability: { numerator: "1", denominator: "2" },
          },
          {
            payout: "142000000",
            probability: { numerator: "1", denominator: "2" },
          },
        ],
      },
      pool: {
        planHash,
        runHash,
        seedBudget: 20,
        searched: 20,
        assignedRtp: { numerator: "24", denominator: "25" },
        assignedHitRate: { numerator: "1", denominator: "1" },
        missingProbability: { numerator: "0", denominator: "1" },
        shortfalls: [],
        buckets: [
          {
            payout: "50000000",
            probability: { numerator: "1", denominator: "2" },
            conditionalShare: { numerator: "1", denominator: "1" },
            missingStatus: null,
            outcomes: [{ ordinal: 0, payout: "50000000" }],
          },
          {
            payout: "142000000",
            probability: { numerator: "1", denominator: "2" },
            conditionalShare: { numerator: "1", denominator: "1" },
            missingStatus: null,
            outcomes: [{ ordinal: 1, payout: "142000000" }],
          },
        ],
      },
    };
    const buyNatural = {
      version: 1,
      inputDigest,
      resultDigest,
      snapshotHash,
      cap: "5000000000",
      distribution: { method: "unsupported", evaluatorVersion: 8 },
    };

    const decoded = decodeAnalysis(
      { inputDigest, resultDigest },
      { data: buyInput, digest: inputDigest },
      { data: buyResult, digest: resultDigest },
      buyNatural,
    );
    expect(decoded.wager).toBe(buyWager);
    expect(decoded.wagerMode).toEqual(buyWagerMode);
    expect(decoded.planned.rtp).toEqual({ numerator: 24n, denominator: 25n });
    expect(decoded.final.rtp).toEqual({ numerator: 24n, denominator: 25n });
    expect(decoded.final.partialReturn).toEqual({
      numerator: 1n,
      denominator: 2n,
    });
    expect(decoded.final.profit).toEqual({ numerator: 1n, denominator: 2n });

    // Validate breakdown unexaminedRtp divides by 100× wager (not hardcoded 1×):
    // Ordinal 0 (50× payout, prob 1/2) unexamined => unexaminedRtp = (1/2) * (50/100) = 1/4!
    // Ordinal 1 (142× payout, prob 1/2) examined => award rtp = (1/2) * (142/100) = 71/100!
    // Sum: 1/4 + 71/100 = 96/100 = 24/25 = creditedRtp!
    const breakdownPayload = {
      version: 1,
      inputDigest,
      resultDigest,
      payout: null,
      breakdown: {
        coverage: { numerator: "1", denominator: "1" },
        missing: { numerator: "0", denominator: "1" },
        unexamined: { numerator: "1", denominator: "2" },
        creditedRtp: { numerator: "24", denominator: "25" },
        unexaminedRtp: { numerator: "1", denominator: "4" },
        seeds: 2,
        grids: 2,
        patterns: 2,
        awards: [
          [
            {
              mode: ["base", "free-spins"],
              rule: "line",
              line: "mid",
              symbol: "A",
            },
            {
              rtp: { numerator: "71", denominator: "100" },
              events: [{ ordinal: 1, sequence: 5 }],
            },
          ],
        ],
        tags: [],
        features: [],
        experiences: [
          {
            fingerprint: "1".repeat(64),
            chance: { numerator: "1", denominator: "2" },
            events: [{ ordinal: 0, sequence: null }],
          },
          {
            fingerprint: "2".repeat(64),
            chance: { numerator: "1", denominator: "2" },
            events: [{ ordinal: 1, sequence: 5 }],
          },
        ],
      },
    };
    const parsedBreakdown = readBreakdown(
      breakdownPayload,
      {
        owner: "tester",
        run: { id: "a".repeat(32), inputDigest, resultDigest },
      },
      decoded,
      "",
    );
    expect(parsedBreakdown.unexaminedRtp).toEqual({
      numerator: 1n,
      denominator: 4n,
    });
    expect(parsedBreakdown.creditedRtp).toEqual({
      numerator: 24n,
      denominator: 25n,
    });

    const user = userEvent.setup();
    render(<AnalysisReport analysis={decoded} />);
    const ranges = screen.getByRole("group", { name: "Payout ranges chart" });
    expect(
      within(ranges).getByRole("button", { name: "Payout range <1× cost" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Distribution" }));
    expect(
      screen.getByText("payout × base wager", { exact: true }),
    ).toBeInTheDocument();
    const chart = screen.getByRole("group", { name: "Exact payouts chart" });
    expect(
      within(chart).getByRole("button", { name: "142× payout" }),
    ).toHaveAccessibleDescription("Planned Chance, 50% Final Chance, 50%");
  });
});

describe("Natural evidence that a run does not have", () => {
  const half = { numerator: "1", denominator: "2" };
  const provisionalResult = {
    ...result,
    data: {
      ...result.data,
      allocation: {
        ...result.data.allocation,
        exacts: [
          { payout: "0", probability: half },
          { payout: cap, probability: half },
        ],
        rtp: { numerator: "2", denominator: "1" },
        hitRate: half,
      },
      pool: {
        ...result.data.pool,
        buckets: [
          {
            payout: "0",
            probability: half,
            conditionalShare: null,
            missingStatus: "unsearched",
            outcomes: [],
          },
          {
            payout: cap,
            probability: half,
            conditionalShare: one,
            missingStatus: null,
            outcomes: [{ payout: cap, ordinal: 2 }],
          },
        ],
        assignedRtp: { numerator: "2", denominator: "1" },
        assignedHitRate: half,
        missingProbability: half,
      },
    },
  };
  const decode = (
    distribution: unknown,
    outcome: Parameters<typeof decodeAnalysis>[2] = result,
  ) =>
    decodeAnalysis(identity, input, outcome, {
      ...natural,
      distribution,
    });
  const hidden = [
    [
      "a run over the enumeration limit",
      { method: "unavailable", combinations: "248832", limit: 10000 },
      "Natural odds are unknown. 248,832 possibilities exceed the enumeration limit of 10,000. Search observations do not estimate natural odds.",
    ],
    [
      "an unsupported evaluator",
      { method: "unsupported", evaluatorVersion: 5 },
      "Natural odds are unknown. Complete-round enumeration is unavailable for this game’s evaluator.",
    ],
  ] as const;
  const reasons = (container: HTMLElement) =>
    [...container.querySelectorAll(".ui-panel-footer p")]
      .map((line) => line.textContent)
      .filter((text) => text?.startsWith("Natural odds are unknown."));
  const namesNatural = (container: HTMLElement) =>
    [
      ...container.querySelectorAll(
        ".result-legend, .result-table thead, .result-inspector-series, .analysis-source-stats, .analysis-visually-hidden",
      ),
    ].filter((node) => /natural/iu.test(node.textContent ?? ""));
  const metricNames = [/^Chance$/u, /^RTP$/u, /^Variance$/u];

  it.each(hidden)(
    "leaves Natural out of every series for %s and says why once",
    async (_name, distribution, reason) => {
      const user = userEvent.setup();
      const { container } = render(
        <AnalysisReport analysis={decode(distribution)} />,
      );
      expect(screen.getByText(/^planned 100%/u)).toBeVisible();
      expect(screen.getByText(/^planned \d[\d.]*×$/u)).toBeVisible();
      expect(
        screen.getByRole("heading", { name: "Planned to final" }),
      ).toBeVisible();
      expect(screen.getByText("planned → final")).toBeInTheDocument();
      expect(screen.queryByText(/natural to final/iu)).toBeNull();
      expect(
        screen.getByText("Provable uncapped maximum").nextElementSibling,
      ).toHaveTextContent("Unknown");
      for (const view of ["Overview", "Distribution"]) {
        await user.click(screen.getByRole("button", { name: view }));
        for (const metric of metricNames) {
          await user.click(screen.getByRole("button", { name: metric }));
          expect(namesNatural(container)).toEqual([]);
          expect(reasons(container)).toEqual([reason]);
        }
      }
    },
  );

  it("keeps Natural, its real zeros and single missing figures for an enumerated run", async () => {
    const user = userEvent.setup();
    const lost = decode({
      method: "enumerated",
      combinations: "4",
      counts: { "0": 4 },
      uncappedMaximum: "0",
    });
    const { container } = render(<AnalysisReport analysis={lost} />);
    expect(screen.getByText("natural 0%")).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Natural to final" }),
    ).toBeVisible();
    expect(reasons(container)).toEqual([]);
    await user.click(screen.getByRole("button", { name: /^Variance$/u }));
    expect(
      screen.getByRole("button", { name: "Payout range 1–5×" }),
    ).toHaveAccessibleDescription(
      "Natural Variance share, unavailable Planned Variance share, unavailable Final Variance share, unavailable",
    );
  });

  it("keeps enumerated natural odds beside a provisional pool", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <AnalysisReport
        analysis={decode(natural.distribution, provisionalResult)}
      />,
    );
    expect(screen.getByText("natural 25%")).toBeVisible();
    expect(reasons(container)).toEqual([]);
    const bar = () => screen.getByRole("button", { name: "Payout range 1–5×" });
    for (const [metric, figure] of [
      [/^Chance$/u, "Natural Chance, 25%"],
      [/^RTP$/u, "Natural RTP contribution, 100 pp"],
      [/^Variance$/u, "Natural Variance share, 75%"],
    ] as const) {
      await user.click(screen.getByRole("button", { name: metric }));
      expect(bar()).toHaveAccessibleDescription(
        expect.stringContaining(figure) as string,
      );
    }
    expect(bar()).toHaveAccessibleDescription(
      expect.stringContaining("Final Variance share, unavailable") as string,
    );
  });

  it("sets the Overview subtitle only while the shown run lacks natural odds", () => {
    const draft = createStudioDraft(
      decodeLinesDraft(orchardLines),
      decodeLinesDraft,
      "subtitle",
    );
    const review = { label: "Review for export", onClick: () => undefined };
    const subtitle = () =>
      analyzeActionState(draft).get().presentation?.Overview?.subtitle;
    const page = (analysis: ReturnType<typeof decode> | undefined) => (
      <AnalysisReport
        {...(analysis && { analysis })}
        studioDraft={draft}
        review={review}
      />
    );
    const unknown = decode(hidden[1][1]);
    const { rerender, unmount } = render(page(unknown));
    expect(subtitle()).toBe("The retained pool against your plan.");
    expect(analyzeActionState(draft).get().views?.Overview).toBeUndefined();
    rerender(page(decode(natural.distribution)));
    expect(subtitle()).toBeUndefined();
    rerender(page(unknown));
    expect(subtitle()).toBe("The retained pool against your plan.");
    rerender(page(undefined));
    expect(subtitle()).toBeUndefined();
    rerender(page(unknown));
    unmount();
    expect(subtitle()).toBeUndefined();
  });
});
