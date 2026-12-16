import { awardUnits } from "../round-contract/resolution-exact";
import { resolveLines } from "../round-contract/resolution";
import { decodeLinesDraft, linesAuthoringJson } from "./lines-draft";
import type { LinesDraft } from "./lines-draft";
import { multiplier, payKey } from "./paytable-model";
import { countStops } from "./reel-constraints";
import type { FitSettings } from "./fit-settings";
import { variantDraft } from "./fit-variants";

export interface CandidateEdits {
  awards: readonly { symbolId: string; count: number; amount: string }[];
  counts: readonly { reel: number; symbolId: string; count: number }[];
}

export async function fitIdentity(draft: LinesDraft) {
  const serialized = JSON.stringify(draft.targets, (_key, value: unknown) =>
    typeof value === "bigint" ? value.toString() : value,
  );
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(serialized),
  );
  const targetHash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const definition: unknown = JSON.parse(linesAuthoringJson(draft));
  if (
    !definition ||
    typeof definition !== "object" ||
    Array.isArray(definition)
  )
    throw new Error("Expected a Lines authoring draft.");
  const authoring = JSON.stringify({ ...definition, targetHash });
  return {
    authoring,
    targetHash,
    mathHash: (await resolveLines(authoring)).mathHash,
  };
}

function rebuildStrips(
  draft: LinesDraft,
  edits: CandidateEdits["counts"],
  settings: FitSettings,
) {
  return draft.strips.map((original, reel) => {
    const changes = edits.filter((edit) => edit.reel === reel);
    if (!changes.length) return original;
    const deltas = new Map<string, number>();
    for (const { symbolId, count } of changes) {
      const bound = settings.counts.find(
        (entry) => entry.reel === reel && entry.symbolId === symbolId,
      );
      if (
        !bound ||
        count < bound.min ||
        count > bound.max ||
        deltas.has(symbolId)
      )
        throw new Error("The candidate changes a protected reel count.");
      deltas.set(symbolId, count - countStops(original, symbolId));
    }
    const locks = new Set(
      settings.stopLocks
        .filter((lock) => lock.reel === reel)
        .map(({ stop }) => stop),
    );
    const strip = [...original];
    const replacements: number[] = [];
    // The driver collects surplus at the rightmost unlocked positions and
    // fills the collected stops in reverse order with incoming IDs in sort order.
    for (const [stop, id] of Array.from(strip.entries()).reverse()) {
      const delta = deltas.get(id) ?? 0;
      if (delta < 0 && !locks.has(stop)) {
        deltas.set(id, delta + 1);
        replacements.push(stop);
      }
    }
    for (const id of Array.from(deltas.keys()).sort()) {
      const count = deltas.get(id) ?? 0;
      if (count < 0) throw new Error("The candidate moves a locked stop.");
      for (let position = 0; position < count; position += 1) {
        const stop = replacements.pop();
        if (stop === undefined)
          throw new Error("The candidate changes the reel length.");
        strip[stop] = id;
      }
    }
    if (replacements.length)
      throw new Error("The candidate changes the reel length.");
    return strip;
  });
}

export async function resolveFitCandidate(
  draft: LinesDraft,
  candidate: {
    snapshotHash: string;
    edits: CandidateEdits;
    iteration?: number;
  },
  settings: FitSettings,
) {
  const { edits, snapshotHash } = candidate;
  if (settings.variants) {
    if (edits.awards.length || edits.counts.length || !candidate.iteration)
      throw new Error("The candidate is outside the frozen search.");
    const next = variantDraft(draft, settings.variants, candidate.iteration);
    decodeLinesDraft(next);
    if (
      (await resolveLines(linesAuthoringJson(next))).mathHash !== snapshotHash
    )
      throw new Error("The proposed snapshot could not be verified.");
    return next;
  }
  const updates = new Map<string, string>();
  for (const edit of edits.awards) {
    const key = payKey(edit);
    const bound = settings.awards.find((entry) => payKey(entry) === key);
    const amount = BigInt(edit.amount);
    if (
      !bound ||
      amount < BigInt(bound.min) ||
      amount > BigInt(bound.max) ||
      amount % BigInt(bound.increment) !== 0n ||
      updates.has(key)
    )
      throw new Error("The candidate changes a protected award.");
    updates.set(key, multiplier(amount));
  }
  const awards = draft.awards.map((award) => {
    const next = updates.get(payKey(award));
    return next === undefined ? award : { ...award, multiplier: next };
  });
  const amounts = new Map(
    awards.map((award) => [
      payKey(award),
      BigInt(awardUnits([award.multiplier], "exact")),
    ]),
  );
  for (const group of settings.ties) {
    if (new Set(group.map((key) => amounts.get(payKey(key)))).size !== 1)
      throw new Error("The candidate changes a protected award tie.");
  }
  for (const [low, high] of settings.awardOrder) {
    if ((amounts.get(payKey(low)) ?? 0n) > (amounts.get(payKey(high)) ?? 0n))
      throw new Error("The candidate changes protected tier order.");
  }
  const strips = rebuildStrips(draft, edits.counts, settings);
  const next = { ...draft, awards, strips };
  decodeLinesDraft(next);
  if ((await resolveLines(linesAuthoringJson(next))).mathHash !== snapshotHash)
    throw new Error("The proposed snapshot could not be verified.");
  return next;
}
