import { useState } from "react";
import { fraction } from "../round-contract/allocation-fraction";
import type { AllocationFraction } from "../round-contract/allocation-fraction";
import {
  decimalText,
  multiplier,
  percent,
  rangeLabel,
} from "../model/live-mix-display";
import type { LinesAllocationLedger } from "../model/lines-allocation";
import {
  compositions,
  matchesRound,
  partitionRounds,
} from "../model/round-partitions";
import type { TargetRound } from "../model/round-partitions";

type Breakdown = ReturnType<typeof partitionRounds>;
type Payout = Breakdown["payouts"][number];

function Metrics({
  chance,
  mean,
  payout,
}: Pick<Payout, "chance" | "mean" | "payout">) {
  return (
    <span className="studio-round-metrics">
      {percent(chance)} chance ·{" "}
      {mean ? decimalText(mean) + "× mean" : "— mean"} ·{" "}
      {decimalText(payout, 100n)} RTP points
    </span>
  );
}

function SeedDetails({ seed, base, bonus, visits, extensions }: TargetRound) {
  const label = seed.startsWith("0".repeat(56))
    ? BigInt("0x" + seed).toString()
    : seed.slice(0, 12) + "…";
  return (
    <details>
      <summary>Seed {label}</summary>
      <p className="studio-round-seed">{seed}</p>
      <p>
        Base {multiplier(base)} · Free Spins {multiplier(bonus)} · {visits}{" "}
        {visits === 1 ? "visit" : "visits"} · {extensions}{" "}
        {extensions === 1 ? "extension" : "extensions"}
      </p>
    </details>
  );
}

function PayoutDetails({
  item,
  seedWeights,
  original,
}: {
  item: Payout;
  original: Payout;
  seedWeights: ReadonlyMap<string, AllocationFraction>;
}) {
  return (
    <details className="studio-round-branch">
      <summary>
        {multiplier(item.amount)} payout <Metrics {...item} />
      </summary>
      {item.compositions.map((group) => (
        <details className="studio-round-branch" key={group.composition}>
          <summary>
            {compositions[group.composition]} <Metrics {...group} />
          </summary>
          {group.patterns.map((pattern) => (
            <details className="studio-round-branch" key={pattern.pattern}>
              <summary>
                Pattern{" "}
                {1 +
                  (original.compositions
                    .find(
                      ({ composition }) => composition === group.composition,
                    )
                    ?.patterns.findIndex(
                      ({ pattern: id }) => id === pattern.pattern,
                    ) ?? 0)}{" "}
                · {pattern.seeds.length}{" "}
                {pattern.seeds.length === 1 ? "seed" : "seeds"}{" "}
                <Metrics {...pattern} />
              </summary>
              <p className="studio-round-seed">{pattern.label}</p>
              <ul className="studio-round-seeds">
                {pattern.seeds.map((round) => (
                  <li key={round.seed}>
                    <SeedDetails {...round} />
                    <span>
                      {percent(seedWeights.get(round.seed) ?? fraction(0n))}{" "}
                      chance
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </details>
      ))}
    </details>
  );
}

export function RoundBreakdown({
  rounds,
  weights,
  ledger,
}: {
  rounds: readonly TargetRound[];
  weights: readonly AllocationFraction[];
  ledger?: LinesAllocationLedger;
}) {
  const [tags, setTags] = useState<string[]>([]);
  const filters = [...new Set(rounds.flatMap((round) => round.tags))].sort();
  const seedWeights = new Map(
    rounds.map(({ seed }, index) => [seed, weights[index] ?? fraction(0n)]),
  );
  const filtered = rounds.filter((round) => matchesRound(round, { tags }));
  const result = partitionRounds(rounds, weights, ledger?.wager);
  const payouts = tags.length
    ? partitionRounds(
        filtered,
        filtered.map(({ seed }) => seedWeights.get(seed) ?? fraction(0n)),
        ledger?.wager,
      ).payouts
    : result.payouts;
  const render = (items: readonly Payout[]) =>
    items.map((item) => (
      <PayoutDetails
        key={String(item.amount)}
        item={item}
        original={
          result.payouts.find(({ amount }) => amount === item.amount) ?? item
        }
        seedWeights={seedWeights}
      />
    ));
  return (
    <>
      <dl className="studio-round-stats" aria-label="Complete-round metrics">
        <div>
          <dt>Base RTP points</dt>
          <dd>{decimalText(result.base, 100n)}</dd>
        </div>
        <div>
          <dt>Free Spins RTP points</dt>
          <dd>{decimalText(result.bonus, 100n)}</dd>
        </div>
        <div>
          <dt>Free Spins entry chance</dt>
          <dd>{percent(result.visits)}</dd>
        </div>
        <div>
          <dt>Mean per visit</dt>
          <dd>
            {result.bonusMean ? decimalText(result.bonusMean) + "×" : "—"}
          </dd>
        </div>
        <div>
          <dt>Extensions per paid round</dt>
          <dd>{decimalText(result.extensions)}</dd>
        </div>
        <div>
          <dt>Payout variance (wager²)</dt>
          <dd>{decimalText(result.variance)}</dd>
        </div>
      </dl>
      <details>
        <summary>Filter by overlapping tags</summary>
        <fieldset className="studio-round-tags">
          <legend>Show seeds matching all selected tags</legend>
          {filters.map((tag) => (
            <label key={tag}>
              <input
                type="checkbox"
                checked={tags.includes(tag)}
                onChange={({ currentTarget }) =>
                  setTags(
                    currentTarget.checked
                      ? [...tags, tag]
                      : tags.filter((item) => item !== tag),
                  )
                }
              />
              {tag}
            </label>
          ))}
        </fieldset>
      </details>
      {tags.length > 0 && (
        <p>Matching seeds retain their original round chances.</p>
      )}
      {payouts.length === 0 && <p>No complete rounds match these tags.</p>}
      {ledger ? (
        <>
          {render(payouts.filter(({ amount }) => amount === 0n))}
          {ledger.ranges.map(({ remainder }, index) => {
            const { lower, upper, includesUpper } = remainder;
            const items = payouts.filter(
              ({ amount }) =>
                amount >= lower &&
                (includesUpper ? amount <= upper : amount < upper),
            );
            return (
              items.length > 0 && (
                <details className="studio-round-branch" key={String(lower)}>
                  <summary>{rangeLabel(ledger, index)}</summary>
                  {render(items)}
                </details>
              )
            );
          })}
        </>
      ) : (
        render(payouts)
      )}
    </>
  );
}
