import type { GenerationSettings } from "../generation/client";
import type { StudioDraft } from "../studio-preview/draft";
import {
  decodeLinesDraft,
  linesAuthoringJson,
  type LinesDraft,
} from "../studio-preview/lines-draft";
import {
  applyPayRow,
  multiplier,
  payKey,
  readPayCell,
} from "../studio-preview/paytable-model";
import { awardUnits } from "../round-contract/resolution-exact";
import { feasibilityPlan } from "../targets/feasibility-client";
import { buildAllocationLedger } from "../targets/lines-allocation";

type Draft = StudioDraft<LinesDraft>;
type Cell = Pick<LinesDraft["awards"][number], "symbolId" | "count">;
type Revision = ReturnType<Draft["revision"]["get"]>;
export const sweepBudgets = [64, 256, 512] as const;

export function sweepParameters(draft: LinesDraft) {
  return draft.awards.flatMap(({ symbolId, count }) => {
    const cell = { symbolId, count };
    const symbol = draft.symbols.find((item) => item.id === symbolId);
    const pay = readPayCell(draft, cell);
    if (!symbol?.enabled || !pay.amount || pay.policy === "Locked") return [];
    return [
      {
        cell,
        key: payKey(cell),
        label: `${symbol.name} · ${count} matches`,
        amount: pay.amount,
        increment: pay.increment,
        min: pay.rule?.min,
        max: pay.rule?.max,
      },
    ];
  });
}

export function prepareSweep(
  source: Revision,
  cell: Cell,
  lower: string,
  upper: string,
  seedBudget: number,
) {
  const current = readPayCell(source.value, cell);
  if (!current.amount || current.policy === "Locked")
    throw new Error("Choose an enabled award that is unlocked.");
  if (!sweepBudgets.some((budget) => budget === seedBudget))
    throw new Error("Choose a supported sweep budget.");
  if (![lower, upper].every((value) => /^\d{1,14}(?:\.\d{1,6})?$/u.test(value)))
    throw new Error("Enter positive awards with up to six decimal places.");
  const units = (value: string) => BigInt(awardUnits([value], "exact"));
  const low = units(lower);
  const high = units(upper);
  const center = units(current.amount);
  if (low <= 0n || low >= center || center >= high)
    throw new Error(
      "The current award must be strictly between the two bounds.",
    );
  const points = [low, center, high].map((units) => {
    const value = multiplier(units);
    const copy = decodeLinesDraft(
      applyPayRow(source.value, cell.symbolId, new Map([[cell.count, value]])),
    );
    const authoring = linesAuthoringJson(copy);
    return { value, units: units.toString(), authoring };
  });
  const settings: GenerationSettings = {
    // The fixed prefix makes the three points use the same seed ordinals and
    // permits a byte-for-byte reproduction of the center.
    seedPrefix: Array<number>(24).fill(0),
    seedBudget,
    maxRetained: seedBudget,
    evidenceSeeds: 0,
    enumerationLimit: 10_000,
  };
  return {
    source,
    cell,
    points,
    plan: feasibilityPlan(buildAllocationLedger(source.value.targets)),
    settings,
    seedCost: points.length * seedBudget,
  };
}

export type PreparedSweep = ReturnType<typeof prepareSweep>;
export type SweepPoint = PreparedSweep["points"][number];

export async function runSweep(
  points: readonly SweepPoint[],
  signal: AbortSignal,
  run: (point: SweepPoint, index: number) => Promise<unknown>,
) {
  for (const [index, point] of points.entries()) {
    if (signal.aborted) break;
    await run(point, index);
  }
}

export function adoptSweepPoint(
  draft: Draft,
  sweep: PreparedSweep,
  point: { value: string; status: string },
) {
  if (
    point.status !== "succeeded" ||
    !sweep.points.some(({ value }) => value === point.value)
  )
    throw new Error("Choose a completed sweep point.");
  if (draft.pending.get() || draft.revision.get() !== sweep.source)
    throw new Error("The draft changed. Preview a new sweep before adopting.");
  const { symbolId, count } = sweep.cell;
  draft.edit("Adopt swept award", (value) =>
    applyPayRow(value, symbolId, new Map([[count, point.value]])),
  );
}
