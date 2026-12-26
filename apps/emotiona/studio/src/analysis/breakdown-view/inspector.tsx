import { Button } from "@slotbench/ui/button";
import { InspectorTabs } from "../../stage-kit/inspector-tabs";
import { TabPanel as SegmentedPanel } from "@slotbench/ui/tabs";
import { Skeleton } from "@slotbench/ui/skeleton";
import { useEffect, useId, useState } from "react";
import type { ReactNode } from "react";
import { linesAuthoringJson } from "../../model/lines-draft";
import type { LinesDraft } from "../../model/lines-draft";
import { bucketColor } from "../../model/bucket-color";
import { draftDimensions } from "../../model/grid-dimensions";
import { multiplier } from "../../model/live-mix-display";
import { resolveLines } from "../../round-contract/resolution";
import type { Layout } from "../../round-contract/topology";
import { sum } from "../../round-contract/allocation-fraction";
import type { AllocationFraction } from "../../round-contract/allocation-fraction";
import { approximate, rangesForWager } from "../report";
import type { Analysis } from "../evidence";
import type { SampleSelection } from "../sampling";
import type { Breakdown } from "../breakdown";
import {
  awardKey,
  awardLabels,
  compact,
  featureKey,
  featureRtp,
  groupLines,
  groupSymbols,
  isHoldSpinFeature,
  modeColorAt,
  modePathLabel,
  neutral,
  rangeIndexFor,
  rangeSeedCounts,
  rankAwards,
  summarizeHoldSpinAwards,
  zeroFraction,
} from "./grouping";
import type {
  Award,
  BreakdownInspectorState,
  BreakdownSelectionState,
  Inspect,
} from "./grouping";
import {
  Bar,
  EmptyBreakdown,
  InfoButton,
  EventButtons,
  Exact,
  Facts,
  LineMark,
  RtpBar,
  Share,
  Swatch,
  SymbolBadge,
} from "./parts";
import { rankExperiences } from "./comparison";
import { EventInspector } from "./event-inspector";

function useMatchingDraftLayout(
  draft: LinesDraft | undefined,
  mathHash: string,
  enabled: boolean,
): Layout | undefined {
  const draftLayout = draft?.winRules?.layout;
  const [resolved, setResolved] = useState<{
    draft: LinesDraft;
    mathHash: string | null;
  } | null>(null);
  useEffect(() => {
    if (!enabled || !draft || draftLayout === undefined) return;
    let active = true;
    void Promise.resolve()
      .then(() => resolveLines(linesAuthoringJson(draft)))
      .then(
        ({ mathHash: nextMathHash }) => {
          if (active) setResolved({ draft, mathHash: nextMathHash });
        },
        () => {
          if (active) setResolved({ draft, mathHash: null });
        },
      );
    return () => {
      active = false;
    };
  }, [enabled, draft, draftLayout]);
  return enabled && resolved?.draft === draft && resolved?.mathHash === mathHash
    ? draftLayout
    : undefined;
}

type InspectorTab = NonNullable<BreakdownSelectionState["inspectorTab"]>;

export function BreakdownInspector({
  state,
  analysis,
  selection,
  draft,
  onDimensionChange,
  onClearEvent,
  onOpenCompare,
  onInspectPayouts,
  onSelectTab = () => undefined,
  inspect = () => undefined,
  runDetails,
}: {
  state: BreakdownInspectorState | null;
  analysis: Analysis;
  selection: SampleSelection;
  draft: LinesDraft | undefined;
  onDimensionChange: (dimension: "symbols" | "paylines") => void;
  onClearEvent: () => void;
  onOpenCompare: () => void;
  onInspectPayouts: (rangeIndex: number) => void;
  onSelectTab?: (tab: InspectorTab) => void;
  inspect?: Inspect;
  runDetails?: ReactNode;
}) {
  const tabsId = useId();
  const sel = state?.selection;
  const eventMatchesView =
    !sel?.inspectorView || sel.inspectorView === state?.view;
  const reference = eventMatchesView ? sel?.reference : undefined;
  const tab = eventMatchesView
    ? (sel?.inspectorTab ?? (reference ? "event" : "details"))
    : "details";
  const eventLayout = useMatchingDraftLayout(
    draft,
    analysis.mathHash,
    tab === "event" && Boolean(state?.report && reference),
  );
  const detailLabel =
    state?.view === "Features"
      ? "Feature"
      : state?.view === "Pool Diversity"
        ? sel?.poolView === "experiences"
          ? "Experience"
          : "Range"
        : sel?.dimension === "paylines"
          ? "Line"
          : sel?.dimension === "awards"
            ? "Award"
            : "Symbol";
  const report = state?.report;

  return (
    <div
      className="breakdown-inspector"
      data-event={tab === "event" || undefined}
    >
      <InspectorTabs
        ariaLabel="Breakdown inspector views"
        tabsId={tabsId}
        value={tab}
        onChange={onSelectTab}
        options={[
          { value: "details", label: detailLabel },
          { value: "event", label: "Event" },
          ...(runDetails
            ? [{ value: "run", label: "Run details" } as const]
            : []),
        ]}
      />
      <SegmentedPanel tabsId={tabsId} name="details" active={tab === "details"}>
        {!state || !report ? (
          <Skeleton label="Reading breakdown details" />
        ) : state.view === "Symbols & Lines" ? (
          <AttributionDetails
            report={report}
            draft={draft}
            selection={state.selection}
            inspect={inspect}
            onDimensionChange={onDimensionChange}
          />
        ) : state.view === "Features" ? (
          <FeatureDetails
            report={report}
            draft={draft}
            selected={state.selection.selectedFeature}
            inspect={inspect}
            onOpenCompare={onOpenCompare}
          />
        ) : state.selection.poolView === "experiences" ? (
          <ExperienceDetails
            report={report}
            fingerprint={state.selection.selectedExperience}
            inspect={inspect}
          />
        ) : (
          <RangeDetails
            report={report}
            analysis={analysis}
            payout={state.payout}
            selected={
              state.payout && state.selection.poolView === "natural"
                ? rangeIndexFor(BigInt(state.payout), analysis.wager)
                : state.selection.selectedPoolRange
            }
            onInspectPayouts={onInspectPayouts}
          />
        )}
      </SegmentedPanel>
      <SegmentedPanel tabsId={tabsId} name="event" active={tab === "event"}>
        <>
          <Button
            className="breakdown-event-back"
            type="button"
            onClick={() => onSelectTab("details")}
          >
            ‹ Back to {detailLabel.toLowerCase()}
          </Button>
          {tab === "event" && reference && report ? (
            <EventInspector
              key={reference.ordinal + "/" + reference.sequence}
              selection={selection}
              analysis={analysis}
              reference={reference}
              draft={draft}
              breakdown
              {...(eventLayout !== undefined && { layout: eventLayout })}
              onClose={onClearEvent}
            />
          ) : (
            <EmptyBreakdown title="No event selected">
              Select a recorded round to step through its events.
            </EmptyBreakdown>
          )}
        </>
      </SegmentedPanel>
      {runDetails && (
        <SegmentedPanel tabsId={tabsId} name="run" active={tab === "run"}>
          {runDetails}
        </SegmentedPanel>
      )}
    </div>
  );
}

function InspectorHeading({
  title,
  detail,
  icon,
  id,
}: {
  title: string;
  detail?: string;
  icon?: React.ReactNode;
  id?: string;
}) {
  const [shownId, setShownId] = useState<string>();
  const shown = id !== undefined && shownId === id;
  return (
    <header className="breakdown-inspector-heading">
      {icon}
      <div>
        <div className="breakdown-inspector-title">
          <h2>{title}</h2>
          {id !== undefined && (
            <InfoButton
              label={`${title}, identifier`}
              title={id}
              expanded={shown}
              onToggle={() => setShownId(shown ? undefined : id)}
            />
          )}
        </div>
        {detail && <small>{detail}</small>}
        {shown && (
          <small className="breakdown-identifier">
            Identifier <code>{id}</code>
          </small>
        )}
      </div>
    </header>
  );
}

function RtpFacts({
  part,
  total,
  shareLabel = "Share of RTP",
}: {
  part: AllocationFraction;
  total: AllocationFraction;
  shareLabel?: string;
}) {
  return (
    <Facts
      figures
      items={[
        { label: "RTP points", value: <Exact value={part} unit=" pp" /> },
        { label: shareLabel, value: <Share part={part} total={total} /> },
      ]}
    />
  );
}

function RecordedRounds({
  title,
  events,
  name,
  inspect,
}: {
  title: string;
  events: Parameters<typeof EventButtons>[0]["events"];
  name: string;
  inspect: Inspect;
}) {
  if (events.length === 0) return null;
  return (
    <section className="breakdown-detail-list">
      <h3 className="ui-eyebrow">{title}</h3>
      <EventButtons events={events} name={name} inspect={inspect} />
    </section>
  );
}

function AwardDetailsList({
  awards,
  draft,
  groupRtp,
  byLine,
  inspect,
}: {
  awards: readonly Award[];
  draft: LinesDraft | undefined;
  groupRtp: AllocationFraction;
  byLine: boolean;
  inspect: Inspect;
}) {
  if (!awards.length) return null;
  return (
    <section className="breakdown-detail-list">
      <header>
        <h3 className="ui-eyebrow">
          {byLine ? "By symbol and rule" : "By line and rule"}
        </h3>
        <small>
          {Math.min(6, awards.length)} of {awards.length}
        </small>
      </header>
      {rankAwards(awards)
        .slice(0, 6)
        .map((award, index) => {
          const labels = awardLabels(award, draft);
          return (
            <details key={awardKey(award)} open={index === 0}>
              <summary
                title={[award.symbol, award.line, award.rule, ...award.mode]
                  .filter(Boolean)
                  .join(" · ")}
              >
                {byLine && labels.symbol && (
                  <SymbolBadge
                    symbol={labels.symbol}
                    label={labels.symbolName ?? labels.name}
                    color={labels.symbol.color}
                  />
                )}
                <span className="breakdown-award-caption">
                  <strong>
                    {(byLine ? labels.symbolName : labels.line) ?? labels.rule}
                  </strong>
                  <small>
                    {labels.mode} · {labels.rule}
                  </small>
                </span>
                <strong>
                  <Exact value={award.rtp} unit=" pp" />
                </strong>
                <RtpBar
                  value={award.rtp}
                  max={approximate(groupRtp)}
                  color={labels.symbol?.color ?? neutral}
                />
              </summary>
              {award.events.length ? (
                <EventButtons
                  events={award.events}
                  name="award"
                  inspect={inspect}
                />
              ) : (
                <p className="breakdown-footnote">
                  No recorded event is available for this award.
                </p>
              )}
            </details>
          );
        })}
    </section>
  );
}

const ordinalRules = new Intl.PluralRules("en", { type: "ordinal" });
const ordinalSuffixes = { one: "st", two: "nd", few: "rd" } as const;

function ordinalSuffix(n: number) {
  const category = ordinalRules.select(n);
  return category === "one" || category === "two" || category === "few"
    ? ordinalSuffixes[category]
    : "th";
}

function AttributionDetails({
  report,
  draft,
  selection,
  inspect,
  onDimensionChange,
}: {
  report: Breakdown;
  draft: LinesDraft | undefined;
  selection: BreakdownSelectionState;
  inspect: Inspect;
  onDimensionChange: (dimension: "symbols" | "paylines") => void;
}) {
  if (selection.dimension === "awards") {
    const tag = report.tags.find(
      ({ label }) => label === selection.selectedAward,
    );
    const award =
      report.awards.find(
        (item) => awardKey(item) === selection.selectedAward,
      ) ?? rankAwards(report.awards)[0];
    if (tag)
      return (
        <>
          <InspectorHeading title={tag.label} detail="Overlapping tag" />
          <RtpFacts part={tag.rtp} total={report.creditedRtp} />
          <RecordedRounds
            title="Recorded rounds"
            events={tag.events}
            name="tag"
            inspect={inspect}
          />
        </>
      );
    if (!award)
      return (
        <EmptyBreakdown title="No awards">
          No awards attributed in this selection.
        </EmptyBreakdown>
      );
    const { name, mode, rule, symbol, symbolName } = awardLabels(award, draft);
    return (
      <>
        <InspectorHeading
          title={name}
          detail={mode + " · " + rule}
          id={[award.symbol, award.line, award.rule, ...award.mode]
            .filter(Boolean)
            .join(" · ")}
          icon={
            <SymbolBadge
              large
              symbol={symbol}
              label={symbolName ?? rule}
              color={symbol?.color ?? neutral}
            />
          }
        />
        <RtpFacts part={award.rtp} total={report.creditedRtp} />
        <RecordedRounds
          title="Recorded rounds"
          events={award.events}
          name="award"
          inspect={inspect}
        />
        <p className="breakdown-footnote">
          {award.events.length
            ? "Select a round to open the event that paid this award."
            : "No recorded event is available for this award."}
        </p>
      </>
    );
  }

  if (selection.dimension === "paylines") {
    const lines = groupLines(report, draft);
    const line =
      lines.find(({ id }) => id === selection.selectedLine) ?? lines[0];
    if (!line)
      return (
        <EmptyBreakdown title="No line awards">
          No payline-attributed awards in this selection.
        </EmptyBreakdown>
      );
    const total = lines.reduce((acc, item) => sum(acc, item.rtp), zeroFraction);
    const rank =
      1 + lines.filter((item) => item.approxRtp > line.approxRtp).length;
    return (
      <>
        <InspectorHeading
          title={"Line " + line.label}
          detail={
            new Intl.NumberFormat().format(rank) +
            ordinalSuffix(rank) +
            " of " +
            lines.length +
            (lines.length === 1 ? " line" : " lines")
          }
          id={line.id}
          icon={
            line.rows && (
              <LineMark
                rows={line.rows}
                rowCount={draft ? draftDimensions(draft).rows : 3}
              />
            )
          }
        />
        <RtpFacts
          part={line.rtp}
          total={total}
          shareLabel="Share of line RTP"
        />
        {line.rows && (
          <Facts
            items={[
              {
                label: "Rows, reel 1 to " + line.rows.length,
                value: line.rows.map((row) => row + 1).join(" → "),
              },
            ]}
          />
        )}
        <AwardDetailsList
          key={line.id}
          awards={line.awards}
          draft={draft}
          groupRtp={line.rtp}
          byLine
          inspect={inspect}
        />
        <Button
          type="button"
          variant="secondary"
          className="breakdown-inspector-action"
          onClick={() => onDimensionChange("symbols")}
        >
          View symbols
        </Button>
      </>
    );
  }

  const symbols = groupSymbols(report, draft);
  const symbol =
    symbols.find(({ key }) => key === selection.selectedSymbol) ?? symbols[0];
  if (!symbol)
    return (
      <EmptyBreakdown title="No awards">
        No awards attributed in this selection.
      </EmptyBreakdown>
    );
  return (
    <>
      <InspectorHeading
        title={symbol.label}
        detail="All modes and lines"
        id={symbol.key}
        icon={
          <SymbolBadge
            large
            symbol={symbol.symbol}
            label={symbol.label}
            color={symbol.color}
          />
        }
      />
      <RtpFacts part={symbol.rtp} total={report.creditedRtp} />
      <AwardDetailsList
        key={symbol.key}
        awards={symbol.awards}
        draft={draft}
        groupRtp={symbol.rtp}
        byLine={false}
        inspect={inspect}
      />
      <Button
        type="button"
        variant="secondary"
        className="breakdown-inspector-action"
        onClick={() => onDimensionChange("paylines")}
      >
        Explore line returns
      </Button>
    </>
  );
}

function FeatureDetails({
  report,
  draft,
  selected,
  inspect,
  onOpenCompare,
}: {
  report: Breakdown;
  draft: LinesDraft | undefined;
  selected: string | null;
  inspect: Inspect;
  onOpenCompare: () => void;
}) {
  const feature = report.features.find((item) => featureKey(item) === selected);
  const isReset = feature && isHoldSpinFeature(feature, report, draft);
  const hold = isReset && summarizeHoldSpinAwards(feature.path, report, draft);
  const items = [
    {
      label: "Entry rate",
      value: feature ? (
        <Exact value={feature.entryProbability} />
      ) : (
        "Every round"
      ),
    },
    {
      label: "Visits per round",
      value: feature ? <Exact value={feature.visitsPerRound} unit="" /> : "1",
    },
  ];
  if (feature)
    items.push({
      label: isReset ? "Counter resets per round" : "Retriggers per round",
      value: (
        <Exact
          value={isReset ? feature.resetsPerRound : feature.retriggersPerRound}
          unit=""
        />
      ),
    });
  if (hold && hold.lockedCoinsRtp.numerator > 0n)
    items.push({
      label: "Deferred locked coins",
      value: <Exact value={hold.lockedCoinsRtp} unit=" pp" />,
    });
  if (hold && hold.fullGridBonusRtp.numerator > 0n)
    items.push({
      label: "Full-grid bonus",
      value: <Exact value={hold.fullGridBonusRtp} unit=" pp" />,
    });
  return (
    <>
      <InspectorHeading
        title={feature ? modePathLabel(feature.path, draft) : "Base game"}
        detail="Per paid round"
        id={feature?.path.join(" › ") ?? "base"}
        icon={<Swatch color={modeColorAt(feature ? 1 : 0)} />}
      />
      <RtpFacts
        part={feature?.rtp ?? featureRtp(report).base}
        total={report.creditedRtp}
      />
      <Facts items={items} />
      {feature && (
        <>
          <RecordedRounds
            title="Entries"
            events={feature.entries}
            name="feature entry"
            inspect={inspect}
          />
          {isReset ? (
            <RecordedRounds
              title="Counter resets"
              events={feature.resets}
              name="respin reset"
              inspect={inspect}
            />
          ) : (
            <RecordedRounds
              title="Retriggers"
              events={feature.retriggers}
              name="retrigger"
              inspect={inspect}
            />
          )}
          <p className="breakdown-footnote">
            Nested awards belong to the mode that paid them.
          </p>
        </>
      )}
      <Button
        type="button"
        variant="secondary"
        className="breakdown-inspector-action"
        onClick={onOpenCompare}
      >
        Compare runs
      </Button>
    </>
  );
}

function ExperienceDetails({
  report,
  fingerprint,
  inspect,
}: {
  report: Breakdown;
  fingerprint: string | undefined;
  inspect: Inspect;
}) {
  const item =
    report.experiences.find(
      (experience) => experience.fingerprint === fingerprint,
    ) ?? rankExperiences(report.experiences)[0];
  if (!item)
    return (
      <EmptyBreakdown title="No retained experiences">
        Choose a payout with retained seeds.
      </EmptyBreakdown>
    );
  return (
    <ExperienceSeeds key={item.fingerprint} item={item} inspect={inspect} />
  );
}

function ExperienceSeeds({
  item,
  inspect,
}: {
  item: Breakdown["experiences"][number];
  inspect: Inspect;
}) {
  const [limit, setLimit] = useState(8);
  return (
    <>
      <InspectorHeading
        title="Experience"
        detail={item.fingerprint.slice(0, 10)}
        id={item.fingerprint}
      />
      <Facts
        figures
        items={[
          { label: "Chance", value: <Exact value={item.chance} digits={4} /> },
          { label: "Seeds", value: item.events.length.toLocaleString() },
        ]}
      />
      <section className="breakdown-detail-list">
        <h3 className="ui-eyebrow">Recorded seeds</h3>
        {item.events.slice(0, limit).map(({ ordinal, sequence }) =>
          sequence === null ? (
            <p key={ordinal} className="breakdown-event-unavailable">
              <strong>Seed {ordinal}</strong>
              <small>
                Recorded event unavailable for this seed within the inspection
                budget.
              </small>
            </p>
          ) : (
            <EventButtons
              key={ordinal}
              events={[{ ordinal, sequence }]}
              name="experience"
              inspect={inspect}
            />
          ),
        )}
        {item.events.length > limit && (
          <Button
            type="button"

            onClick={() => setLimit((n) => n + 8)}
          >
            Show more seeds
          </Button>
        )}
      </section>
      <p className="breakdown-footnote">
        Select a seed to open the first grid of its recorded round.
      </p>
      <section className="breakdown-detail-list">
        <h3 className="ui-eyebrow">Fingerprint</h3>
        <code>{item.fingerprint}</code>
      </section>
    </>
  );
}

function RangeDetails({
  report,
  analysis,
  payout,
  selected,
  onInspectPayouts,
}: {
  report: Breakdown;
  analysis: Analysis;
  payout: string;
  selected: number;
  onInspectPayouts: (index: number) => void;
}) {
  const index = selected;
  const range = analysis.final.ranges[index];
  const label = rangesForWager(analysis.wager)[index]?.label ?? "Pool";
  const seeds = rangeSeedCounts(analysis)[index] ?? 0;
  const ratio = report.seeds > 0 ? (100 * report.grids) / report.seeds : 0;
  return (
    <>
      <InspectorHeading
        title={label}
        detail="Retained seeds"
        icon={<Swatch color={bucketColor(index)} />}
      />
      <Facts
        figures
        items={[
          {
            label: "Chance",
            value: range ? <Exact value={range.probability} /> : "—",
          },
          { label: "Seeds", value: seeds.toLocaleString() },
          {
            label: "Payouts",
            value: range?.returns.length.toLocaleString() ?? "0",
          },
        ]}
      />
      <section className="breakdown-detail-list">
        <h3 className="ui-eyebrow">
          {payout
            ? "Seeds that pay " + multiplier(BigInt(payout))
            : "All retained seeds"}
        </h3>
        <Facts
          items={[
            { label: "Distinct grids", value: report.grids.toLocaleString() },
            {
              label: "Extra copies",
              value: Math.max(0, report.seeds - report.grids).toLocaleString(),
            },
            {
              label: "Distinct grids / seeds",
              value: report.seeds > 0 ? compact.format(ratio) + "%" : "—",
            },
          ]}
        />
        <Bar width={ratio} color="var(--color-secondary)" />
      </section>
      <p className="breakdown-footnote">
        Look at both duplication and concentration. Different seeds can carry
        very different probabilities.
      </p>
      <Button
        type="button"
        variant="secondary"
        className="breakdown-inspector-action"
        onClick={() => onInspectPayouts(index)}
      >
        Inspect payouts
      </Button>
    </>
  );
}
