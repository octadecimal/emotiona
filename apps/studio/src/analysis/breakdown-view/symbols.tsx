import { useMemo, useState, type ReactNode } from "react";
import type { Breakdown } from "../breakdown";
import type { LinesDraft } from "../../model/lines-draft";
import { draftDimensions } from "../../model/grid-dimensions";
import { defaultDimensions } from "../../round-contract/composed";
import { sum } from "../../round-contract/allocation-fraction";
import { multiplier } from "../../model/live-mix-display";
import { approximate } from "../report";
import {
  awardKey,
  awardLabels,
  groupSymbols,
  groupLines,
  rankAwards,
  neutral,
  zeroFraction,
} from "./grouping";
import type { BreakdownSelectionState } from "./grouping";
import {
  DataRow,
  EmptyBreakdown,
  Exact,
  LineMark,
  PanelFooter,
  PanelHeading,
  PaylineHeatmap,
  RowHead,
  RowName,
  RtpBar,
  Share,
  Stack,
  SymbolBadge,
} from "./parts";

export function Symbols({
  report,
  coverage,
  draft,
  selection,
  payout,
  showAll,
  select,
}: {
  report: Breakdown;
  coverage: ReactNode;
  draft: LinesDraft | undefined;
  selection: BreakdownSelectionState;
  payout: string;
  showAll: () => void;
  select: (item: Partial<BreakdownSelectionState>) => void;
}) {
  if (selection.dimension === "awards") {
    return (
      <Awards
        report={report}
        coverage={coverage}
        draft={draft}
        selected={selection.selectedAward}
        select={(selectedAward) => select({ selectedAward })}
      />
    );
  }
  const paylines = selection.dimension === "paylines";
  if (
    !report.awards.some((award) => !paylines || award.line) &&
    (paylines || report.unexaminedRtp.numerator === 0n)
  ) {
    return (
      <section className="breakdown-panel">
        <EmptyBreakdown
          title={
            paylines
              ? "No line awards"
              : "No awards" +
                (payout ? " at " + multiplier(BigInt(payout)) : "")
          }
          action={
            payout &&
            (!paylines ||
              draft?.lines.some((line) => line.enabled !== false)) ? (
              <button
                type="button"
                className="button button-secondary"
                onClick={showAll}
              >
                Show all payouts
              </button>
            ) : undefined
          }
        >
          {paylines
            ? "No payline-attributed awards in this selection."
            : "Rounds that pay nothing have no symbol or line to credit."}
        </EmptyBreakdown>
        <PanelFooter>{coverage}</PanelFooter>
      </section>
    );
  }
  return paylines ? (
    <Paylines
      report={report}
      coverage={coverage}
      draft={draft}
      selected={selection.selectedLine}
      select={(selectedLine) => select({ selectedLine })}
    />
  ) : (
    <SymbolRows
      report={report}
      coverage={coverage}
      draft={draft}
      selected={selection.selectedSymbol}
      select={(selectedSymbol) => select({ selectedSymbol })}
    />
  );
}

function SymbolRows({
  report,
  coverage,
  draft,
  selected,
  select,
}: {
  report: Breakdown;
  coverage: ReactNode;
  draft: LinesDraft | undefined;
  selected: string | null;
  select: (key: string) => void;
}) {
  const groups = groupSymbols(report, draft);
  const active = groups.find(({ key }) => key === selected) ?? groups[0];
  const max = approximate(groups[0]?.rtp ?? zeroFraction);
  const unexamined = approximate(report.unexaminedRtp);
  const segments = groups.map(({ label, color, rtp }) => ({
    label,
    color,
    weight: approximate(rtp),
  }));
  if (unexamined > 0)
    segments.push({
      label: "Credits awaiting classification",
      color: neutral,
      weight: unexamined,
    });

  return (
    <>
      <section className="breakdown-panel">
        <PanelHeading
          title="RTP by symbol"
          detail="All modes, one paying symbol per award"
        />
        <div className="breakdown-chart">
          <Stack segments={segments} />
        </div>
        <div className="breakdown-rows breakdown-symbol-rows">
          <RowHead labels={["Symbol", "Contribution", "Share", "RTP points"]} />
          {groups.map((group) => (
            <DataRow
              key={group.key}
              selected={group === active}
              onSelect={() => select(group.key)}
            >
              <RowName
                title={group.label}
                id={group.key}
                detail={
                  <>
                    <Share part={group.rtp} total={report.creditedRtp} /> of RTP
                  </>
                }
                icon={
                  <SymbolBadge
                    symbol={group.symbol}
                    label={group.label}
                    color={group.color}
                  />
                }
              />
              <RtpBar value={group.rtp} max={max} color={group.color} />
              <span>
                <Share part={group.rtp} total={report.creditedRtp} />
              </span>
              <strong>
                <Exact value={group.rtp} unit=" pp" />
              </strong>
            </DataRow>
          ))}
          {report.unexamined.numerator > 0n && (
            <Total
              label="Credits awaiting classification"
              value={report.unexaminedRtp}
            />
          )}
          <Total label="Total credited RTP" value={report.creditedRtp} share />
        </div>
        <PanelFooter>
          <p>
            Each credit is assigned once, to its winning symbol, line or rule,
            and mode.
          </p>
          {coverage}
        </PanelFooter>
      </section>
    </>
  );
}

function Total({
  label,
  value,
  share = false,
}: {
  label: string;
  value: Breakdown["creditedRtp"];
  share?: boolean;
}) {
  return (
    <div className="breakdown-row breakdown-total">
      <span>{label}</span>
      <span />
      <span>
        {share && value.numerator > 0n ? (
          <Share part={value} total={value} />
        ) : (
          ""
        )}
      </span>
      <strong>
        <Exact value={value} unit=" pp" />
      </strong>
    </div>
  );
}

function Paylines({
  report,
  coverage,
  draft,
  selected,
  select,
}: {
  report: Breakdown;
  coverage: ReactNode;
  draft: LinesDraft | undefined;
  selected: string | null;
  select: (id: string) => void;
}) {
  const dimensions = draft ? draftDimensions(draft) : defaultDimensions;
  const lines = groupLines(report, draft, dimensions);
  const active = lines.find(({ id }) => id === selected) ?? lines[0];
  const max = approximate(lines[0]?.rtp ?? zeroFraction);
  const total = lines.reduce((acc, line) => sum(acc, line.rtp), zeroFraction);
  return (
    <>
      <section className="breakdown-panel">
        <PanelHeading
          title="RTP through each position"
          detail={active?.rows && "Line " + active.label + " drawn in white"}
        />
        <div className="breakdown-chart">
          <PaylineHeatmap
            lines={lines}
            selectedLine={active}
            draft={draft}
            dimensions={dimensions}
          />
        </div>
      </section>
      <section className="breakdown-panel" aria-label="Paylines">
        <div className="breakdown-rows breakdown-symbol-rows">
          <RowHead
            labels={[
              "Payline",
              "Contribution",
              "Share of line RTP",
              "RTP points",
            ]}
          />
          {lines.map((line) => (
            <DataRow
              key={line.id}
              selected={line === active}
              onSelect={() => select(line.id)}
            >
              <RowName
                title={line.label}
                id={line.id}
                detail={
                  <>
                    <Share part={line.rtp} total={total} /> of line RTP
                  </>
                }
                icon={
                  line.rows && (
                    <LineMark rows={line.rows} rowCount={dimensions.rows} />
                  )
                }
              />
              <RtpBar
                value={line.rtp}
                max={max}
                color={line === active ? "var(--color-foreground)" : neutral}
              />
              <span>
                <Share part={line.rtp} total={total} />
              </span>
              <strong>
                <Exact value={line.rtp} unit=" pp" />
              </strong>
            </DataRow>
          ))}
          <Total
            label={
              "All line awards, " +
              lines.length +
              (lines.length === 1 ? " line" : " lines")
            }
            value={total}
            share
          />
        </div>
        <PanelFooter>
          <p>Each position adds up the lines that cross it.</p>
          {coverage}
        </PanelFooter>
      </section>
    </>
  );
}

function Awards({
  report,
  coverage,
  draft,
  selected,
  select,
}: {
  report: Breakdown;
  coverage: ReactNode;
  draft: LinesDraft | undefined;
  selected: string | undefined;
  select: (id: string) => void;
}) {
  const [limit, setLimit] = useState(8);
  const awards = useMemo(() => rankAwards(report.awards), [report.awards]);
  const active =
    selected !== undefined &&
    (report.tags.some(({ label }) => label === selected) ||
      awards.some((award) => awardKey(award) === selected))
      ? selected
      : awards[0] && awardKey(awards[0]);
  const max = approximate(awards[0]?.rtp ?? zeroFraction);
  return (
    <>
      <section className="breakdown-panel">
        <PanelHeading
          title="Every award"
          detail={awards.length.toLocaleString() + " awards, highest first"}
        />
        {awards.length === 0 ? (
          <EmptyBreakdown title="No awards">
            No awards attributed in this selection.
          </EmptyBreakdown>
        ) : (
          <div className="breakdown-rows breakdown-award-rows">
            <RowHead
              labels={[
                "Award",
                "Mode",
                "Rule",
                "Contribution",
                "Share",
                "RTP points",
              ]}
            />
            {awards.slice(0, limit).map((award) => {
              const id = awardKey(award);
              const labels = awardLabels(award, draft);
              const color = labels.symbol?.color ?? neutral;
              return (
                <DataRow
                  key={id}
                  selected={id === active}
                  onSelect={() => select(id)}
                >
                  <RowName
                    title={labels.name}
                    detail={labels.mode + " · " + labels.rule}
                    id={[award.symbol, award.line, award.rule, ...award.mode]
                      .filter(Boolean)
                      .join(" · ")}
                    icon={
                      <SymbolBadge
                        symbol={labels.symbol}
                        label={labels.symbolName ?? labels.rule}
                        color={color}
                      />
                    }
                  />
                  <span>{labels.mode}</span>
                  <span>{labels.rule}</span>
                  <RtpBar value={award.rtp} max={max} color={color} />
                  <span>
                    <Share part={award.rtp} total={report.creditedRtp} />
                  </span>
                  <strong>
                    <Exact value={award.rtp} unit=" pp" />
                  </strong>
                </DataRow>
              );
            })}
          </div>
        )}
        {awards.length > limit && (
          <div className="breakdown-more">
            <button
              type="button"
              className="button"
              onClick={() => setLimit((n) => n + 8)}
            >
              Show more awards
            </button>
          </div>
        )}
        {report.tags.length === 0 && <PanelFooter>{coverage}</PanelFooter>}
      </section>
      {report.tags.length > 0 && (
        <section className="breakdown-panel">
          <PanelHeading
            title="Overlapping tags"
            detail="An award can carry several, so these do not add up"
          />
          <div className="breakdown-rows breakdown-symbol-rows">
            {report.tags.map((tag) => (
              <DataRow
                key={tag.label}
                selected={active === tag.label}
                onSelect={() => select(tag.label)}
              >
                <RowName
                  title={tag.label}
                  detail={
                    <>
                      <Share part={tag.rtp} total={report.creditedRtp} /> of RTP
                    </>
                  }
                />
                <RtpBar value={tag.rtp} max={max} color={neutral} />
                <span>
                  <Share part={tag.rtp} total={report.creditedRtp} />
                </span>
                <strong>
                  <Exact value={tag.rtp} unit=" pp" />
                </strong>
              </DataRow>
            ))}
          </div>
          <PanelFooter>{coverage}</PanelFooter>
        </section>
      )}
    </>
  );
}
