import { readRecord } from "../games/client";
import type { LinesDraft } from "../studio-preview/lines-draft";
import {
  cellWeightRows,
  decodeCellWeights,
} from "../studio-preview/reel-source";

function maximumTriggerCount(
  draft: LinesDraft,
  symbolId: string,
  feature: boolean,
) {
  const override =
    feature && "featureWeights" in draft ? draft.featureWeights : undefined;
  const weights =
    override !== undefined
      ? decodeCellWeights(override, draft)
      : draft.source === "independent"
        ? cellWeightRows(draft)
        : undefined;
  if (weights)
    return weights.some(([id, weight]) => id === symbolId && weight > 0)
      ? 15
      : 0;

  // A cyclic draw reveals three consecutive stops per reel, including wrap.
  return draft.strips.reduce(
    (total, strip) =>
      total +
      strip.reduce(
        (max, id, stop) =>
          Math.max(
            max,
            Number(id === symbolId) +
              Number(strip[(stop + 1) % strip.length] === symbolId) +
              Number(strip[(stop + 2) % strip.length] === symbolId),
          ),
        0,
      ),
    0,
  );
}

export function preserveFeatureTrigger(before: LinesDraft, after: LinesDraft) {
  // The shared draft decoder retains this field when Free Spins is supported.
  if (!("freeSpins" in before) || before.freeSpins === undefined) return after;
  const { symbolId, entryThreshold, retriggerThreshold } = readRecord(
    before.freeSpins,
  );
  if (
    typeof symbolId !== "string" ||
    typeof entryThreshold !== "number" ||
    typeof retriggerThreshold !== "number"
  )
    throw new Error("The draft has invalid Free Spins trigger settings.");

  const breaksTrigger = (feature: boolean, threshold: number) => {
    const from = maximumTriggerCount(before, symbolId, feature);
    const to = maximumTriggerCount(after, symbolId, feature);
    return (from >= threshold && to < threshold) || (from > 0 && to === 0);
  };

  if (breaksTrigger(false, entryThreshold))
    throw new Error(
      `This reel change would make the Free Spins entry trigger “${symbolId}” unreachable.`,
    );
  if (breaksTrigger(true, retriggerThreshold))
    throw new Error(
      `This reel change would make the Free Spins retrigger “${symbolId}” unreachable.`,
    );
  return after;
}
