import { describe, expect, it } from "vitest";
import study from "../../../../docs/solar-ridge/service/study.json";
import {
  beginPayoutPlan,
  createPayoutDraft,
  editPayoutOdds,
  editPayoutQuota,
  finishPayoutPlan,
  inspectPayoutDraft,
  restorePayoutDraft,
  restorePayoutEdit,
  selectFittedQuotas,
  setPayoutBalance,
  startExplicitQuotas,
} from "./payout-draft";
import type { PayoutDraft } from "./payout-draft";
import { previewSpec, previewTransport } from "./preview-fixtures";
import { createServiceClient, parseRunSpec, serializeRunSpec } from "./service";

function studySpec(name: string) {
  const saved = study.find((entry) => entry.name === name);
  if (!saved) throw new Error(`Missing study fixture ${name}.`);
  return parseRunSpec(saved.request.body);
}

const initial = studySpec("initial");
const variant = studySpec("variant-g32");
const studyPlan = {
  quotas: [70000, 13869, 7990, 4200, 2101, 1131, 520, 130, 59],
  targetSigma: 5.197055695292768,
  keepPercent: 20,
  estimatedDraws: "196667",
  limitingBucket: 8,
  rtpContributionPoints: [
    0, 6.9345, 11.985, 12.6, 14.707, 15.834, 16.64, 8.45, 8.85,
  ],
};

const signal = () => new AbortController().signal;
const json = (value: unknown) =>
  new Response(JSON.stringify(value), {
    headers: { "Content-Type": "application/json" },
  });

function planRequest(draft: PayoutDraft) {
  const pending = beginPayoutPlan(draft);
  if (!pending) throw new Error("Expected an available plan request.");
  return pending;
}

describe("payout draft", () => {
  it.each(study)("round-trips the saved $name spec", ({ request }) => {
    const opening = parseRunSpec(request.body);
    const draft = createPayoutDraft(opening);
    const { spec } = inspectPayoutDraft(draft);

    expect(spec && serializeRunSpec(spec)).toBe(serializeRunSpec(opening));
  });

  it("edits a full-precision variant without snapping odds or changing unrelated inputs", () => {
    const opening = createPayoutDraft(variant);
    const original = inspectPayoutDraft(opening);
    const edited = editPayoutOdds(opening, 8, "0.080");
    const result = inspectPayoutDraft(edited);

    expect(result.odds.slice(1, 8)).toEqual(original.odds.slice(1, 8));
    expect(result.odds[0]).toBe("69.75569761022299");
    expect(result.oddsZeroAdjustment).toBe("-0.00207522564612");
    expect(result.spec).toEqual({
      ...variant,
      thresholds: [
        0.6975569761022299,
        0.8368875841284587,
        0.9169009109912885,
        0.958756110341139,
        0.9799261737949606,
        0.9912602050051114,
        Number("0.9970595742600909"),
        0.9992,
        1,
      ],
    });
    const restored = inspectPayoutDraft(restorePayoutDraft(edited, opening));
    expect(serializeRunSpec(restored.spec)).toBe(serializeRunSpec(variant));
    expect(restored.spec?.thresholds).toBe(original.spec?.thresholds);
    expect(inspectPayoutDraft(opening).odds).toEqual(original.odds);
  });

  it("undoes a slider's odds and 0× adjustment while retaining a quota edit", () => {
    const opening = createPayoutDraft(variant);
    const earlier = editPayoutOdds(opening, 8, "0.080");
    const odds = editPayoutOdds(earlier, 8, "0.081");
    const both = editPayoutQuota(odds, 8, "60");
    const restored = inspectPayoutDraft(
      restorePayoutEdit(both, earlier, "odds"),
    );
    const snapshot = inspectPayoutDraft(earlier);

    expect(restored.spec?.thresholds).toEqual(snapshot.spec?.thresholds);
    expect(restored.odds).toEqual(snapshot.odds);
    expect(restored.oddsZeroAdjustment).toBe("-0.00207522564612");
    expect(restored.quotas?.[0]).toBe("69999");
    expect(restored.quotas?.[8]).toBe("60");
    expect(restored.quotaZeroAdjustment).toBe(-1);
  });

  it("balances manual changes with exact signed differences and edits 0× directly", () => {
    const opening = createPayoutDraft(initial);
    const manual = setPayoutBalance(opening, "odds", "manual");
    const changed = editPayoutOdds(manual, 8, "0.031");
    const invalid = inspectPayoutDraft(changed);

    expect(invalid.oddsDifference).toBe("+0.001");
    expect(invalid.issues).toMatchObject([
      { field: "odds", bucket: null, code: "invalid-total" },
    ]);
    expect(invalid.projection.candidateRtpPercent).toBeCloseTo(73.07);
    expect(beginPayoutPlan(changed)).toBeNull();

    const balanced = inspectPayoutDraft(editPayoutOdds(changed, 0, "77.599"));
    expect(balanced.oddsDifference).toBe("0");
    expect(balanced.spec?.thresholds[0]).toBe(0.77599);
    expect(balanced.oddsZeroAdjustment).toBeNull();

    const autoChanged = editPayoutOdds(opening, 8, "0.031");
    const autoToggled = setPayoutBalance(
      setPayoutBalance(autoChanged, "odds", "manual"),
      "odds",
      "auto",
    );
    expect(inspectPayoutDraft(autoToggled).oddsZeroAdjustment).toBe("-0.001");
  });

  it("keeps cuts whose exact prefix was restored by a separate manual edit", () => {
    const opening = setPayoutBalance(
      createPayoutDraft(initial),
      "odds",
      "manual",
    );
    const edited = editPayoutOdds(
      editPayoutOdds(opening, 0, "77.599999"),
      1,
      "9.400001",
    );
    const restored = editPayoutOdds(
      editPayoutOdds(edited, 0, "77.60"),
      1,
      "9.40",
    );

    expect(inspectPayoutDraft(edited).spec?.thresholds).toEqual([
      0.77599999,
      ...initial.thresholds.slice(1),
    ]);
    expect(inspectPayoutDraft(restored).spec?.thresholds).toBe(
      inspectPayoutDraft(opening).spec?.thresholds,
    );
    expect(serializeRunSpec(inspectPayoutDraft(restored).spec)).toBe(
      serializeRunSpec(initial),
    );
  });

  it.each(["", "0.0310001", "1e-2", "-1", "100.000001"])(
    "keeps an invalid deliberate odds edit visible (%j)",
    (text) => {
      const draft = editPayoutOdds(createPayoutDraft(initial), 8, text);
      const view = inspectPayoutDraft(draft);
      expect(view.odds[8]).toBe(text);
      expect(view.issues).toMatchObject([
        { field: "odds", bucket: 8, code: "invalid-entry" },
      ]);
      expect(view.spec).toBeNull();
    },
  );

  it("surfaces a negative 0× balance for edits over the available odds or count", () => {
    const opening = createPayoutDraft(variant);
    const odds = editPayoutOdds(opening, 8, "100");
    const quotas = editPayoutQuota(odds, 8, "100000");
    const view = inspectPayoutDraft(quotas);
    expect(view.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: "odds",
          bucket: 0,
          code: "invalid-entry",
        }),
        expect.objectContaining({
          field: "quotas",
          bucket: 0,
          code: "invalid-entry",
        }),
      ]),
    );
    expect(view.spec).toBeNull();
    expect(editPayoutOdds(odds, 0, "1")).toBe(odds);
  });

  it("keeps a signed quota imbalance visible and accepts its manual 0× correction", () => {
    const opening = setPayoutBalance(
      createPayoutDraft(variant),
      "quotas",
      "manual",
    );
    const changed = editPayoutQuota(opening, 8, "58");
    expect(inspectPayoutDraft(changed)).toMatchObject({
      quotaDifference: -1,
      spec: null,
      issues: [{ field: "quotas", bucket: null, code: "invalid-total" }],
    });
    const balanced = editPayoutQuota(changed, 0, "70001");
    expect(inspectPayoutDraft(balanced).spec?.quotas).toEqual({
      mode: "fixed",
      counts: [70001, 13869, 7990, 4200, 2101, 1131, 520, 130, 58],
    });
  });

  it("permits equal final thresholds for an empty quota and rejects zero odds for a supplied quota", () => {
    const odds = editPayoutOdds(createPayoutDraft(variant), 8, "0");
    expect(inspectPayoutDraft(odds)).toMatchObject({
      issues: [{ field: "odds", bucket: 8, code: "unsupplied-quota" }],
      spec: null,
    });
    const empty = inspectPayoutDraft(editPayoutQuota(odds, 8, "0"));
    expect(empty.spec?.thresholds.slice(7)).toEqual([1, 1]);
    expect(empty.quotas?.[0]).toBe("70059");
    expect(empty.issues).toEqual([]);
  });

  it("preserves subnormal source odds and reports them if shifted cutpoints collapse", () => {
    const spec = parseRunSpec({
      ...initial,
      thresholds: [0, 5e-324, 0.5, 0.75, 0.8, 0.85, 0.9, 0.95, 1],
    });
    const opening = createPayoutDraft(spec);
    expect(inspectPayoutDraft(opening).spec?.thresholds[1]).toBe(5e-324);
    expect(inspectPayoutDraft(opening).odds[1]).toMatch(/^0\.0{321}5$/u);

    const shifted = editPayoutOdds(opening, 8, "4.99");
    expect(inspectPayoutDraft(shifted)).toMatchObject({
      spec: null,
      issues: [{ field: "odds", bucket: 1, code: "collapsed-odds" }],
    });
    expect(
      serializeRunSpec(
        inspectPayoutDraft(restorePayoutEdit(shifted, opening, "odds")).spec,
      ),
    ).toBe(serializeRunSpec(spec));
  });
});

describe("payout draft planning", () => {
  it("waits for a current fitted plan, ignores a late A–B–A response and permits retry", async () => {
    const opening = createPayoutDraft(previewSpec("complete"));
    const client = createServiceClient(previewTransport);
    const first = planRequest(opening);
    expect(inspectPayoutDraft(first.draft)).toMatchObject({
      planning: { status: "pending" },
      countsStatus: "fitted-pending",
      canStartExplicit: false,
      canGenerate: false,
    });
    expect(startExplicitQuotas(first.draft)).toBe(first.draft);
    expect(beginPayoutPlan(first.draft)).toBeNull();

    const changed = editPayoutOdds(first.draft, 8, "0.001");
    const second = planRequest(restorePayoutDraft(changed, opening));
    expect(second.request.key).toBe(first.request.key);
    const plan = await client.plan(first.request.spec, signal());
    expect(finishPayoutPlan(second.draft, first.request, { plan })).toBe(
      second.draft,
    );
    expect(startExplicitQuotas(second.draft)).toBe(second.draft);

    const rejected = finishPayoutPlan(second.draft, second.request, {
      plan: { ...plan, estimatedDraws: "1" },
    });
    const failed = inspectPayoutDraft(rejected);
    expect(failed.planning.status).toBe("failed");
    expect(
      failed.planning.status === "failed" && failed.planning.message,
    ).toMatch(/retry/i);
    expect(failed.canStartExplicit).toBe(false);
    expect(startExplicitQuotas(rejected)).toBe(rejected);

    const retry = planRequest(rejected);
    const validated = finishPayoutPlan(retry.draft, retry.request, {
      plan: await client.plan(retry.request.spec, signal()),
    });
    const fixed = startExplicitQuotas(validated);
    expect(inspectPayoutDraft(fixed)).toMatchObject({
      spec: {
        ...retry.request.spec,
        quotas: { mode: "fixed", counts: plan.quotas },
      },
      planning: { status: "idle" },
      canGenerate: false,
    });
    expect(
      inspectPayoutDraft(selectFittedQuotas(fixed)).spec?.quotas.mode,
    ).toBe("fitted");
  });

  it("keeps fitted quotas and updates the fixture editor and tour projections", async () => {
    const pending = planRequest(createPayoutDraft(initial));
    const client = createServiceClient((path, body) => {
      expect(path).toBe("/api/v1/plan");
      expect(body).toBe(serializeRunSpec(initial));
      return Promise.resolve(json(studyPlan));
    });
    const plan = await client.plan(pending.request.spec, signal());
    const opening = finishPayoutPlan(pending.draft, pending.request, { plan });
    const original = inspectPayoutDraft(opening);
    expect(original.projection.candidateRtpPercent).toBeCloseTo(72.92);
    expect(original.projection.supply).toMatchObject({
      estimatedDraws: "196667",
      limitingBucket: 8,
    });

    for (const [odds, estimatedDraws, limitingBucket] of [
      ["0.031", "190323", 8],
      ["0.039", "151283", 8],
      ["0.040", "147543", 1],
    ] as const) {
      const draft = editPayoutOdds(opening, 8, odds);
      const view = inspectPayoutDraft(draft);
      expect(view.spec?.quotas.mode).toBe("fitted");
      expect(view.countsStatus).toBe("fitted-provisional");
      expect(view.projection.supply).toMatchObject({
        estimatedDraws,
        limitingBucket,
      });
      expect(view.projection.retained?.rtpPercent).toBe(96.0005);
      expect(view.canGenerate).toBe(false);
      expect(startExplicitQuotas(draft)).toBe(draft);
    }
    expect(
      inspectPayoutDraft(editPayoutOdds(opening, 8, "0.031")).projection
        .candidateRtpPercent,
    ).toBeCloseTo(73.07);
  });

  it("warns about an exploratory RTP miss and permits generation when the plan is validated", async () => {
    const opening = createPayoutDraft(
      parseRunSpec({
        ...initial,
        budget: 0,
        quotas: { mode: "fixed", counts: studyPlan.quotas },
      }),
    );
    const edited = editPayoutQuota(opening, 8, "60");
    const pending = planRequest(edited);
    const plan = {
      ...studyPlan,
      quotas: [69999, 13869, 7990, 4200, 2101, 1131, 520, 130, 60],
      keepPercent: null,
      estimatedDraws: "200001",
      rtpContributionPoints: [
        0, 6.9345, 11.985, 12.6, 14.707, 15.834, 16.64, 8.45, 9,
      ],
    };
    const noDraws = {
      counts: [0, 0, 0, 0, 0, 0, 0, 0, 0],
      count: 0,
      twicePayout: 0,
      rtpPercent: null,
      hitPercent: null,
      sigma: null,
    };
    const run = {
      plan,
      candidates: noDraws,
      retained: noDraws,
      checks: {
        rtp: false,
        hitRate: false,
        volatility: false,
        poolSize: false,
        quotas: false,
      },
      shuffledSeeds: [],
      drawBuckets: [],
      bucketFillAt: [null, null, null, null, null, null, null, null, null],
      lastFillAt: null,
    };
    const client = createServiceClient((path, body) => {
      expect(JSON.parse(body)).toEqual({
        ...initial,
        budget: 0,
        quotas: { mode: "fixed", counts: plan.quotas },
      });
      return Promise.resolve(json(path === "/api/v1/plan" ? plan : run));
    });
    const validated = await client.plan(pending.request.spec, signal());
    const draft = finishPayoutPlan(pending.draft, pending.request, {
      plan: validated,
    });
    const view = inspectPayoutDraft(draft);

    expect(view.projection.retained).toMatchObject({
      rtpPercent: 96.1505,
      hitPercent: 30.001,
      misses: ["rtp"],
    });
    expect(view.canGenerate).toBe(true);
    await expect(
      client.generate(pending.request.spec, signal()),
    ).resolves.toEqual(run);

    const unplanned = inspectPayoutDraft(editPayoutQuota(opening, 8, "1000"));
    expect(unplanned.projection.retained).toMatchObject({
      targetSigma: null,
      misses: ["rtp", "hitRate"],
    });
    const withTarget = inspectPayoutDraft(editPayoutQuota(draft, 8, "1000"));
    expect(withTarget.projection.retained).toMatchObject({
      targetSigma: studyPlan.targetSigma,
      misses: ["rtp", "hitRate", "volatility"],
    });
  });

  it("projects the lowest-index supply tie and reports u64 estimate overflow", () => {
    const tie = createPayoutDraft(
      parseRunSpec({
        ...initial,
        poolSize: 2,
        quotas: { mode: "fixed", counts: [1, 1, 0, 0, 0, 0, 0, 0, 0] },
        thresholds: [0.5, 1, 1, 1, 1, 1, 1, 1, 1],
      }),
    );
    expect(inspectPayoutDraft(tie).projection.supply).toEqual({
      status: "estimated",
      estimatedDraws: "2",
      limitingBucket: 0,
    });

    const overflow = createPayoutDraft(
      parseRunSpec({
        ...initial,
        poolSize: 1,
        quotas: { mode: "fixed", counts: [1, 0, 0, 0, 0, 0, 0, 0, 0] },
        thresholds: [5e-324, 1, 1, 1, 1, 1, 1, 1, 1],
      }),
    );
    expect(inspectPayoutDraft(overflow).projection.supply).toEqual({
      status: "overflow",
      estimatedDraws: null,
      limitingBucket: 0,
    });
  });
});
