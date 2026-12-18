import type { LinesDraft } from "../studio-preview/lines-draft";
import { linesMode, resolveModeDraft } from "../studio-preview/mode-overrides";
import { cellWeightRows } from "../studio-preview/reel-source";

function maximumTriggerCount(
  draft: LinesDraft,
  symbolId: string,
  modeId: string,
) {
  const active = resolveModeDraft(draft, modeId).draft;
  if (active.source === "independent") {
    return cellWeightRows(active).some(
      ([id, weight]) => id === symbolId && weight > 0,
    )
      ? 15
      : 0;
  }

  // A cyclic draw reveals three consecutive stops per reel, including wrap.
  return active.strips.reduce(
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
  const breaksTrigger = (
    symbolId: string,
    targetModeId: string,
    threshold: number,
  ) => {
    const from = maximumTriggerCount(before, symbolId, targetModeId);
    const to = maximumTriggerCount(after, symbolId, targetModeId);
    return (from >= threshold && to < threshold) || (from > 0 && to === 0);
  };

  if (before.freeSpins) {
    const { modeId, symbolId, entryThreshold, retriggerThreshold } =
      before.freeSpins;
    if (breaksTrigger(symbolId, linesMode.id, entryThreshold))
      throw new Error(
        `This reel change would make the Free Spins entry trigger “${symbolId}” unreachable.`,
      );
    if (breaksTrigger(symbolId, modeId, retriggerThreshold))
      throw new Error(
        `This reel change would make the Free Spins retrigger “${symbolId}” unreachable.`,
      );
  }
  if (before.holdSpin) {
    const { modeId, symbolId, entryThreshold } = before.holdSpin;
    if (breaksTrigger(symbolId, linesMode.id, entryThreshold))
      throw new Error(
        `This reel change would make the Hold & Spin entry trigger “${symbolId}” unreachable.`,
      );
    if (breaksTrigger(symbolId, modeId, 1))
      throw new Error(
        `This reel change would make the Hold & Spin lock symbol “${symbolId}” unreachable.`,
      );
  }
  return after;
}
