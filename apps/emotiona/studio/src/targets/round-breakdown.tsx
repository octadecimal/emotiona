import { menuClassName } from "@slotbench/ui/menu";
import { buttonClassName, Button } from "@slotbench/ui/button";
import * as Popover from "@radix-ui/react-popover";
import { useState } from "react";
import { fraction, quotient, sum } from "../round-contract/allocation-fraction";
import type { AllocationFraction } from "../round-contract/allocation-fraction";
import {
  decimalText,
  multiplier,
  percent,
  rangeLabel,
  rangeColor,
} from "../model/live-mix-display";
import type { LinesAllocationLedger } from "../model/lines-allocation";
import {
  compositions,
  matchesRound,
  partitionRounds,
} from "../model/round-partitions";
import type { TargetRound } from "../model/round-partitions";

import { usePhoneLayout } from "../stage-kit/sticky-chrome";
import { RoundInspectorPortal, type RoundInspector } from "./round-inspector";
import { DraftPopover } from "../stage-kit/dismissal";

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

function SeedDetails({
  seed,
  base,
  bonus,
  visits,
  extensions,
  featureName,
}: TargetRound & { featureName: string }) {
  const label = seed.startsWith("0".repeat(56))
    ? BigInt("0x" + seed).toString()
    : seed.slice(0, 12) + "…";
  return (
    <details>
      <summary>Seed {label}</summary>
      <p className="studio-round-seed">{seed}</p>
      <p>
        Base {multiplier(base)} · {featureName} {multiplier(bonus)} · {visits}{" "}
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
  featureName,
  wrapped = true,
}: {
  item: Payout;
  original: Payout;
  featureName: string;
  wrapped?: boolean;
  seedWeights: ReadonlyMap<string, AllocationFraction>;
}) {
  const content = (
    <>
      {item.compositions.map((group) => (
        <details className="studio-round-branch" key={group.composition}>
          <summary>
            {compositions[group.composition].replaceAll(
              "Free Spins",
              featureName,
            )}{" "}
            <Metrics {...group} />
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
                    <SeedDetails {...round} featureName={featureName} />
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
    </>
  );
  if (!wrapped) return content;
  return (
    <details className="studio-round-branch studio-round-payout-disclosure">
      <summary>
        {multiplier(item.amount)} payout <Metrics {...item} />
      </summary>
      {content}
    </details>
  );
}

export function RoundBreakdown({
  rounds,
  weights,
  ledger,
  featureName = "Free Spins",
  inspector,
}: {
  rounds: readonly TargetRound[];
  weights: readonly AllocationFraction[];
  ledger?: LinesAllocationLedger;
  featureName?: string;
  inspector?: RoundInspector | undefined;
}) {
  const phone = usePhoneLayout();
  const [openRange, setOpenRange] = useState<number>();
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
        featureName={featureName}
      />
    ));
  const filter = (
    <fieldset className="studio-round-tags">
      <legend>Show seeds matching all selected tags</legend>
      {tags.length > 0 && (
        <Button type="button" variant="secondary" onClick={() => setTags([])}>
          Clear filter
        </Button>
      )}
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
  );
  const activePayout =
    inspector?.selected?.kind === "round-payout"
      ? payouts.find(({ amount }) => String(amount) === inspector.selected?.id)
      : undefined;
  const payoutRanges = ledger
    ? [
        {
          index: -1,
          label: "No win",
          items: payouts.filter(({ amount }) => amount === 0n),
        },
        ...ledger.ranges.map(({ remainder }, index) => ({
          index,
          label: rangeLabel(ledger, index),
          items: payouts.filter(
            ({ amount }) =>
              amount >= remainder.lower &&
              (remainder.includesUpper
                ? amount <= remainder.upper
                : amount < remainder.upper),
          ),
        })),
      ].filter(({ items }) => items.length > 0)
    : [];
  const rangeInSheet =
    inspector?.selected?.kind === "round-range"
      ? payoutRanges.find(
          ({ index }) => String(index) === inspector.selected?.id,
        )
      : undefined;
  const currentRange =
    activePayout &&
    payoutRanges.find(({ items }) => items.includes(activePayout));

  function exactRow(item: Payout) {
    return (
      <button
        key={String(item.amount)}
        type="button"
        className="studio-round-pay-row studio-round-exact-row"
        aria-pressed={activePayout === item}
        onClick={() =>
          inspector?.inspect({ kind: "round-payout", id: String(item.amount) })
        }
      >
        <span>exactly {multiplier(item.amount)}</span>
        <PayoutValues items={[item]} />
      </button>
    );
  }
  return (
    <>
      <dl className="studio-round-stats" aria-label="Complete-round metrics">
        <div>
          <dt>Base RTP points</dt>
          <dd>{decimalText(result.base, 100n)}</dd>
        </div>
        <div>
          <dt>{featureName} RTP points</dt>
          <dd>{decimalText(result.bonus, 100n)}</dd>
        </div>
        <div>
          <dt>{featureName} entry chance</dt>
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
      {inspector ? (
        phone ? (
          <>
            <Button
              type="button"
              variant="secondary"
              className="studio-round-filter"
              onClick={() =>
                inspector.inspect({ kind: "round-filter", id: "" })
              }
            >
              Filter seeds{tags.length > 0 ? ` (${tags.length})` : ""}
            </Button>
            {inspector.selected?.kind === "round-filter" && (
              <RoundInspectorPortal draft={inspector.draft}>
                <h3 className="ui-heading">Filter seeds</h3>
                {filter}
                <p className="ui-label">
                  Matching seeds retain their original round chances.
                </p>
              </RoundInspectorPortal>
            )}
          </>
        ) : (
          <DraftPopover>
            <Popover.Trigger
              className={buttonClassName({
                variant: "secondary",
                className: "studio-round-filter",
              })}
            >
              Filter seeds{tags.length > 0 ? ` (${tags.length})` : ""}
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                className={menuClassName(
                  "studio-preview studio-round-filter-menu",
                )}
                aria-label="Filter seeds"
                align="end"
                sideOffset={6}
              >
                {filter}
              </Popover.Content>
            </Popover.Portal>
          </DraftPopover>
        )
      ) : (
        <details>
          <summary>Filter by overlapping tags</summary>
          {filter}
        </details>
      )}
      {tags.length > 0 && (
        <p>Matching seeds retain their original round chances.</p>
      )}
      {payouts.length === 0 && (
        <div className="studio-round-no-matches">
          <p>No complete rounds match these tags.</p>
          <Button type="button" variant="secondary" onClick={() => setTags([])}>
            Clear filter
          </Button>
        </div>
      )}
      {ledger && inspector && payouts.length > 0 ? (
        <div className="studio-round-payout-table">
          <div className="studio-round-pay-row ui-label" aria-hidden="true">
            <span>Payout</span>
            <span>Chance</span>
            <span>RTP</span>
            <span>Avg pay</span>
            <span>Seeds</span>
          </div>
          {payoutRanges.map(({ index, label, items }) => (
            <div key={index}>
              <button
                type="button"
                className="studio-round-pay-row"
                aria-expanded={phone ? undefined : openRange === index}
                aria-pressed={
                  phone
                    ? rangeInSheet?.index === index ||
                      currentRange?.index === index
                    : undefined
                }
                aria-haspopup={phone ? "dialog" : undefined}
                onClick={() => {
                  if (phone) {
                    const only = items.length === 1 ? items[0] : undefined;
                    inspector.inspect(
                      only
                        ? { kind: "round-payout", id: String(only.amount) }
                        : { kind: "round-range", id: String(index) },
                    );
                  } else {
                    setOpenRange(openRange === index ? undefined : index);
                  }
                }}
              >
                <span>
                  <i
                    aria-hidden="true"
                    style={{ backgroundColor: rangeColor(index) }}
                  />
                  {label}
                </span>
                <PayoutValues items={items} />
              </button>
              {!phone && openRange === index && items.map(exactRow)}
            </div>
          ))}
          {rangeInSheet && (
            <RoundInspectorPortal draft={inspector.draft}>
              <h3 className="ui-heading">{rangeInSheet.label}</h3>
              <div className="studio-round-payout-table studio-round-payouts-in-sheet">
                {rangeInSheet.items.map(exactRow)}
              </div>
            </RoundInspectorPortal>
          )}
          {inspector.selected?.kind === "round-payout" && (
            <RoundInspectorPortal draft={inspector.draft}>
              {activePayout ? (
                <>
                  {phone && currentRange && currentRange.items.length > 1 && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() =>
                        inspector.inspect({
                          kind: "round-range",
                          id: String(currentRange.index),
                        })
                      }
                    >
                      Back to {currentRange.label}
                    </Button>
                  )}
                  <h3 className="ui-heading">
                    {multiplier(activePayout.amount)} payout
                  </h3>
                  <div className="studio-round-pay-row studio-round-inspector-values">
                    <PayoutValues items={[activePayout]} />
                  </div>
                  <h4 className="ui-eyebrow">How rounds earn it</h4>
                  <PayoutDetails
                    item={activePayout}
                    seedWeights={seedWeights}
                    featureName={featureName}
                    wrapped={false}
                    original={
                      result.payouts.find(
                        ({ amount }) => amount === activePayout.amount,
                      ) ?? activePayout
                    }
                  />
                </>
              ) : (
                <p className="ui-label">
                  Select a payout from the replay results.
                </p>
              )}
            </RoundInspectorPortal>
          )}
        </div>
      ) : ledger ? (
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

function PayoutValues({ items }: { items: readonly Payout[] }) {
  const chance = items.reduce(
    (total, item) => sum(total, item.chance),
    fraction(0n),
  );
  const points = items.reduce(
    (total, item) => sum(total, item.payout),
    fraction(0n),
  );
  const seeds = items.reduce(
    (total, item) =>
      total +
      item.compositions.reduce(
        (subtotal, { patterns }) =>
          subtotal +
          patterns.reduce((count, pattern) => count + pattern.seeds.length, 0),
        0,
      ),
    0,
  );
  return (
    <>
      <span aria-label={`Chance ${percent(chance)}`}>{percent(chance)}</span>
      <span aria-label={`RTP ${decimalText(points, 100n)}`}>
        {decimalText(points, 100n)}
      </span>
      <span aria-label="Average pay">
        {chance.numerator ? decimalText(quotient(points, chance)) + "×" : "—"}
      </span>
      <span aria-label={`${seeds} seeds`}>{seeds}</span>
    </>
  );
}
