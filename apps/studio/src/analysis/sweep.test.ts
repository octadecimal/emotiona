import { expect, it, vi } from "vitest";
import { createStudioDraft } from "../studio-preview/draft";
import { decodeLinesDraft } from "../studio-preview/lines-draft";
import { orchardLines } from "../studio-preview/lines-starter";
import { editPay } from "../studio-preview/paytable-model";
import { adoptSweepPoint, prepareSweep, runSweep } from "./sweep";

const cell = { symbolId: "cherry", count: 5 };
const neighbor = { symbolId: "cherry", count: 4 };
const source = decodeLinesDraft(
  editPay(orchardLines, neighbor, {
    policy: "Locked",
    increment: "",
    amount: "0.5",
    min: "",
    max: "",
    preference: "amount",
  }),
);

it("prepares three isolated values and reproduces the center input", () => {
  const draft = createStudioDraft(source, decodeLinesDraft, "base");
  const revision = draft.revision.get();
  const study = prepareSweep(revision, cell, "0.9", "1.1", 64);
  const [low, center, high] = study.points;
  expect(study.seedCost).toBe(192);
  expect(center?.value).toBe("1");
  expect(low?.authoring).not.toEqual(high?.authoring);
  expect(prepareSweep(revision, cell, "0.9", "1.1", 64)).toEqual(study);
  expect(draft.revision.get()).toBe(revision);
  expect(() => prepareSweep(revision, neighbor, "0.4", "0.6", 64)).toThrow(
    /locked/iu,
  );
  expect(() => prepareSweep(revision, cell, "0.4", "1.1", 64)).toThrow();
});

it("adopts only a completed point against the same revision and supports undo", () => {
  const draft = createStudioDraft(source, decodeLinesDraft, "base");
  const revision = draft.revision.get();
  const study = prepareSweep(revision, cell, "0.9", "1.1", 64);
  adoptSweepPoint(draft, study, { value: "1.1", status: "succeeded" });
  expect(draft.revision.get().value.awards).toEqual(
    revision.value.awards.map((award) =>
      award.symbolId === cell.symbolId && award.count === cell.count
        ? { ...award, multiplier: "1.1" }
        : award,
    ),
  );
  expect(draft.revision.get().value.paytable).toEqual(source.paytable);
  expect(() =>
    adoptSweepPoint(draft, study, { value: "0.9", status: "succeeded" }),
  ).toThrow(/changed/iu);
  draft.undo();
  expect(draft.revision.get()).toBe(revision);
  expect(() =>
    adoptSweepPoint(draft, study, { value: "1.1", status: "cancelled" }),
  ).toThrow(/completed/iu);
  draft.redo();
  expect(draft.revision.get().label).toBe("Adopt swept award");
});

it("stops before starting another point and retains point order on cancellation", async () => {
  const draft = createStudioDraft(source, decodeLinesDraft, "base");
  const study = prepareSweep(draft.revision.get(), cell, "0.9", "1.1", 64);
  const controller = new AbortController();
  const run = vi.fn(() => {
    controller.abort();
    return Promise.resolve();
  });
  await runSweep(study.points, controller.signal, run);
  expect(run).toHaveBeenCalledExactlyOnceWith(study.points[0], 0);
});

it("requires payout-only consent for the exact revision with applied round targets", () => {
  const draft = createStudioDraft(source, decodeLinesDraft, "base");
  const original = draft.revision.get();
  const revision = {
    ...original,
    value: {
      ...original.value,
      targets: {
        ...original.value.targets,
        roundTargets: [
          {
            label: "Feature visit rate",
            constraints: [
              {
                metric: "visits",
                relation: ">=",
                value: { numerator: 1n, denominator: 10n },
              },
            ],
          },
        ],
      },
    },
  } as const;
  expect(() => prepareSweep(revision, cell, "0.9", "1.1", 64)).toThrow(
    /payout-only/u,
  );
  expect(() =>
    prepareSweep(revision, cell, "0.9", "1.1", 64, original),
  ).toThrow(/payout-only/u);
  expect(
    prepareSweep(revision, cell, "0.9", "1.1", 64, revision).payoutOnly,
  ).toBe(true);
});

it("rejects a multiplier that exceeds unsigned 64-bit payout units", () => {
  const draft = createStudioDraft(source, decodeLinesDraft, "base");
  expect(() =>
    prepareSweep(
      draft.revision.get(),
      cell,
      "0.9",
      "18446744073709.551616",
      64,
    ),
  ).toThrow(/at most 18446744073709\.551615/u);
});
