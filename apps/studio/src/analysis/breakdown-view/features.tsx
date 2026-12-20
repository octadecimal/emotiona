import type { Breakdown } from "../breakdown";
import type { LinesDraft } from "../../model/lines-draft";
import {
  zeroFraction,
  subtractFraction,
  modeColorAt,
  shareFraction,
  isHoldSpinFeature,
  summarizeHoldSpinAwards,
} from "./grouping";
import type { Inspect } from "./grouping";
import { sum } from "../../round-contract/allocation-fraction";
import { approximate } from "../report";
import { Exact, EventButtons } from "./parts";

export function Features({
  report,
  draft,
  selectedFeature,
  onSelectFeature,
  inspect,
}: {
  report: Breakdown;
  draft: LinesDraft | undefined;
  selectedFeature: number;
  onSelectFeature: (index: number) => void;
  inspect: Inspect;
}) {
  const featuresRtp = report.features.reduce(
    (total, item) => sum(total, item.rtp),
    zeroFraction,
  );
  const baseRtp = subtractFraction(report.creditedRtp, featuresRtp);
  const modes = [
    {
      label: "Base game",
      color: modeColorAt(0),
      rtp: baseRtp,
      entryText: "Every",
      visitsText: "1",
      feature: null as Breakdown["features"][number] | null,
    },
    ...report.features.map((feature, index) => ({
      label: feature.path.join(" / "),
      color: modeColorAt(index + 1),
      rtp: feature.rtp,
      entryText: null as string | null,
      visitsText: null as string | null,
      feature,
    })),
  ];
  const activeIndex = Math.min(selectedFeature, Math.max(0, modes.length - 1));
  const activeMode = modes[activeIndex] ?? modes[0];
  const maxModeRtp = Math.max(
    0.0001,
    ...modes.map((mode) => approximate(mode.rtp) * 100),
  );

  return (
    <>
      <dl className="analysis-kpis">
        <div>
          <dt>Base RTP</dt>
          <dd>
            <Exact value={baseRtp} unit=" pp" />
          </dd>
        </div>
        <div>
          <dt>Features</dt>
          <dd>
            <Exact value={featuresRtp} unit=" pp" />
          </dd>
        </div>
        <div>
          <dt>Total RTP</dt>
          <dd>
            <Exact value={report.creditedRtp} unit="%" />
          </dd>
        </div>
      </dl>

      <section
        className="studio-preview-card"
        data-tour="analyze-breakdown-features"
      >
        <h3>Feature contributions</h3>
        <p>
          Entry probability counts each paid round once. Visits count every
          entry. Retriggers extend an existing visit.
        </p>
        {(report.unexamined.numerator > 0n ||
          report.missing.numerator > 0n) && (
          <p role="status" className="analysis-provisional-status">
            Partial feature metrics. They include examined rounds only.
            {report.unexamined.numerator > 0n && (
              <>
                {" "}
                Probability awaiting inspection{" "}
                <Exact value={report.unexamined} />.
              </>
            )}
            {report.missing.numerator > 0n && (
              <>
                {" "}
                Missing probability <Exact value={report.missing} />.
              </>
            )}
          </p>
        )}

        <div className="analysis-stack" aria-hidden="true">
          {modes.map((mode) => {
            const val = approximate(mode.rtp) * 100;
            return (
              <i
                key={mode.label}
                style={{
                  flex: Math.max(val, 0.0001),
                  background: mode.color,
                }}
              />
            );
          })}
        </div>
        <div className="analysis-deep-keys" aria-hidden="true">
          {modes.map((mode) => (
            <span key={mode.label}>
              <i style={{ background: mode.color }} />
              {mode.label}
            </span>
          ))}
        </div>

        {report.features.length ? (
          <>
            <div className="studio-preview-line analysis-table-block">
              <div className="analysis-arow analysis-arow-labels">
                <span>Mode</span>
                <span>Entry rate</span>
                <span>Visits/rd</span>
                <span>RTP pts</span>
              </div>
              {modes.map((mode, index) => {
                const chosen = index === activeIndex;
                return (
                  <button
                    key={mode.label}
                    type="button"
                    className={`analysis-arow${chosen ? " chosen" : ""}`}
                    aria-pressed={chosen}
                    onClick={() => onSelectFeature(index)}
                  >
                    <span>{mode.label}</span>
                    <span>
                      {mode.feature ? (
                        <Exact value={mode.feature.entryProbability} />
                      ) : (
                        mode.entryText
                      )}
                    </span>
                    <span>
                      {mode.feature ? (
                        <Exact value={mode.feature.visitsPerRound} unit="" />
                      ) : (
                        mode.visitsText
                      )}
                    </span>
                    <span>
                      <Exact value={mode.rtp} unit=" pp" />
                    </span>
                  </button>
                );
              })}
            </div>

            {activeMode && (
              <div className="analysis-call">
                <strong>{activeMode.label}</strong> contributes{" "}
                <Exact value={activeMode.rtp} unit=" pp" />
                {(() => {
                  const share = shareFraction(
                    activeMode.rtp,
                    report.creditedRtp,
                  );
                  return share ? (
                    <>
                      {" "}
                      (<Exact value={share} unit="%" /> of credited RTP)
                    </>
                  ) : null;
                })()}
                .
              </div>
            )}

            <div className="analysis-feature-details">
              {report.features.map((feature, index) => {
                const {
                  path,
                  entryProbability,
                  visitsPerRound,
                  retriggersPerRound,
                  resetsPerRound,
                  rtp,
                  entries,
                  retriggers,
                  resets,
                } = feature;
                const color = modeColorAt(index + 1);
                const pct = Math.max(
                  0,
                  Math.min(100, ((approximate(rtp) * 100) / maxModeRtp) * 100),
                );
                const isReset = isHoldSpinFeature(feature, report, draft);
                const holdSpinAwards = isReset
                  ? summarizeHoldSpinAwards(path, report, draft)
                  : null;
                return (
                  <div
                    key={JSON.stringify(path)}
                    className="analysis-feature-block"
                  >
                    <div className="analysis-breakdown-heading">
                      <h4>{path.join(" / ")}</h4>
                      <strong>
                        <Exact value={rtp} unit=" pp" />
                      </strong>
                    </div>
                    <div className="analysis-mini" aria-hidden="true">
                      <i style={{ width: `${pct}%`, background: color }} />
                    </div>
                    <dl className="analysis-kpis analysis-kpis-4">
                      <div>
                        <dt>Entry probability</dt>
                        <dd>
                          <Exact value={entryProbability} />
                        </dd>
                      </div>
                      <div>
                        <dt>Visits per paid round</dt>
                        <dd>
                          <Exact value={visitsPerRound} unit="" />
                        </dd>
                      </div>
                      <div>
                        <dt>
                          {isReset
                            ? "Counter resets per paid round"
                            : "Retriggers per paid round"}
                        </dt>
                        <dd>
                          <Exact
                            value={
                              isReset ? resetsPerRound : retriggersPerRound
                            }
                            unit=""
                          />
                        </dd>
                      </div>
                      <div>
                        <dt>Credited inside feature</dt>
                        <dd>
                          <Exact value={rtp} unit=" pp" />
                        </dd>
                      </div>
                    </dl>
                    {holdSpinAwards &&
                      (holdSpinAwards.lockedCoinsRtp.numerator > 0n ||
                        holdSpinAwards.fullGridBonusRtp.numerator > 0n) && (
                        <dl className="analysis-kpis analysis-kpis-2">
                          <div>
                            <dt>Deferred locked coins RTP</dt>
                            <dd>
                              <Exact
                                value={holdSpinAwards.lockedCoinsRtp}
                                unit=" pp"
                              />
                            </dd>
                          </div>
                          <div>
                            <dt>Full-grid bonus RTP</dt>
                            <dd>
                              <Exact
                                value={holdSpinAwards.fullGridBonusRtp}
                                unit=" pp"
                              />
                            </dd>
                          </div>
                        </dl>
                      )}
                    <EventButtons
                      events={entries}
                      name="feature entry"
                      inspect={inspect}
                    />
                    {isReset ? (
                      <EventButtons
                        events={resets}
                        name="respin reset"
                        inspect={inspect}
                      />
                    ) : (
                      <EventButtons
                        events={retriggers}
                        name="retrigger"
                        inspect={inspect}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          <p>
            {report.unexamined.numerator || report.missing.numerator
              ? "No feature entries in examined rounds."
              : "No feature entries in this selection."}
          </p>
        )}
      </section>
    </>
  );
}
