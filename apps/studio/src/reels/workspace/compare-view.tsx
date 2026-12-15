import { useState } from "react";
import { useReelRequest } from "../draft/use-reel-request";
import type { ReelForecast } from "../draft/wire";
import { modelNames, reelChanges } from "./comparison";
import { exact } from "./run";
import type { HistoryRun } from "./comparison";
import type { ReelWorkspaceClient } from "./service";
import { missing, rate, specFor, Table } from "./views";

function forecastCount(
  forecast: ReelForecast | null,
  mass: string | undefined,
) {
  if (!forecast) return missing;
  if (forecast.method === "estimated" && (!mass || mass === "0"))
    return "Unseen";
  return (mass ?? "0") + "/" + forecast.denominator;
}

export function Compare({
  active,
  history,
  client,
}: {
  active: HistoryRun;
  history: readonly HistoryRun[];
  client: ReelWorkspaceClient;
}) {
  const choices = history.filter(
    (run) => run.gameId === active.gameId && run.id !== active.id,
  );
  const [id, setId] = useState(
    () => choices.find((run) => run.id === active.sourceRunId)?.id ?? "",
  );
  const baseline = choices.find((run) => run.id === id);
  return (
    <section className="reel-workspace-card">
      <h2>Compare</h2>
      <p>
        Active · {active.label} · {modelNames[active.apiVersion]}
      </p>
      <label>
        Baseline run
        <select
          value={id}
          onChange={(event) => setId(event.currentTarget.value)}
        >
          <option value="">Choose a run</option>
          {choices.map((run) => (
            <option key={run.id} value={run.id}>
              {modelNames[run.apiVersion]} · {run.label}
            </option>
          ))}
        </select>
      </label>
      {baseline && (
        <ReelComparison active={active} baseline={baseline} client={client} />
      )}
    </section>
  );
}

export function ReelComparison({
  active,
  baseline,
  client,
  summary = false,
}: {
  active: HistoryRun;
  baseline: HistoryRun;
  client: ReelWorkspaceClient;
  summary?: boolean;
}) {
  const version = (run: HistoryRun) =>
    run.apiVersion === 3
      ? (run.edit?.fingerprint ?? run.submitted.runFingerprint)
      : (run.swaps ?? []);
  const result = useReelRequest(
    JSON.stringify([
      active.id,
      version(active),
      baseline.id,
      version(baseline),
    ]),
    (signal) => {
      return client.compare(active, baseline, signal);
    },
  );
  const compared = result.status === "ready" ? result.value : undefined;
  const aSpec = specFor(active);
  const bSpec = specFor(baseline);
  const changes =
    active.apiVersion === 3 && baseline.apiVersion === 3
      ? reelChanges(active.submitted.spec.model, baseline.submitted.spec.model)
      : undefined;
  const massByKey = (forecast: ReelForecast | null) =>
    new Map(forecast?.entries.map(({ key, mass }) => [key, mass]));
  const targets = (spec: ReturnType<typeof specFor>) =>
    "rtpMicros" in spec
      ? [
          rate(exact(BigInt(spec.rtpMicros), 1_000_000n)),
          rate(exact(BigInt(spec.hitMicros), 1_000_000n)),
        ]
      : [spec.rtpPercent + "%", spec.hitPercent + "%"];
  const activeMass = massByKey(compared?.active.forecast ?? null);
  const baselineMass = massByKey(compared?.baseline.forecast ?? null);
  const summaryMetrics = [
    "Observed fill",
    "Candidate RTP",
    "Retained count",
    "Retained RTP",
  ];
  return (
    <div className="reel-workspace-card">
      {result.status === "pending" && (
        <p role="status">Regenerating both runs…</p>
      )}
      {result.status === "error" && <p role="alert">{result.message}</p>}
      {compared && (
        <>
          {changes && !summary && (
            <section aria-label="Reel changes">
              <h3>Reel changes</h3>
              {changes.length ? (
                <ul>
                  {changes.map((change) => (
                    <li key={change}>{change}</li>
                  ))}
                </ul>
              ) : (
                <p>Submitted strips, rules and labels match.</p>
              )}
            </section>
          )}
          <Table
            label="Paired results"
            headers={["Metric", "Active", "Baseline"]}
          >
            {[
              [
                "Model",
                modelNames[active.apiVersion],
                modelNames[baseline.apiVersion],
              ],
              ["Start seed", aSpec.seed, bSpec.seed],
              ["Draw budget", aSpec.budget, bSpec.budget],
              ["Pool size", aSpec.poolSize, bSpec.poolSize],
              ["Target RTP", targets(aSpec)[0], targets(bSpec)[0]],
              ["Target hit rate", targets(aSpec)[1], targets(bSpec)[1]],
              ["Volatility", aSpec.volatility, bSpec.volatility],
              [
                "Forecast method",
                compared.active.method,
                compared.baseline.method,
              ],
              [
                "Estimated draws",
                compared.active.estimatedDraws,
                compared.baseline.estimatedDraws,
              ],
              [
                "Observed fill",
                compared.active.lastFillAt ?? "Unfilled",
                compared.baseline.lastFillAt ?? "Unfilled",
              ],
              [
                "Candidate count",
                compared.active.candidates.count,
                compared.baseline.candidates.count,
              ],
              [
                "Candidate RTP",
                rate(compared.active.candidates.rtpPercent),
                rate(compared.baseline.candidates.rtpPercent),
              ],
              [
                "Candidate hit rate",
                rate(compared.active.candidates.hitPercent),
                rate(compared.baseline.candidates.hitPercent),
              ],
              [
                "Retained count",
                compared.active.retained.count,
                compared.baseline.retained.count,
              ],
              [
                "Retained RTP",
                rate(compared.active.retained.rtpPercent),
                rate(compared.baseline.retained.rtpPercent),
              ],
              [
                "Retained hit rate",
                rate(compared.active.retained.hitPercent),
                rate(compared.baseline.retained.hitPercent),
              ],
            ]
              .filter(
                ([label]) =>
                  !summary || summaryMetrics.some((metric) => metric === label),
              )
              .map(([label, active, baseline]) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  <td>{active}</td>
                  <td>{baseline}</td>
                </tr>
              ))}
          </Table>
          {!summary && (
            <>
              <p>
                Candidate RTP change{" "}
                {compared.candidateRtpDelta === null
                  ? missing
                  : rate(compared.candidateRtpDelta).replace("%", " pp")}{" "}
                · Retained RTP change{" "}
                {compared.retainedRtpDelta === null
                  ? missing
                  : rate(compared.retainedRtpDelta).replace("%", " pp")}
              </p>
              <p>
                {compared.sharedSeeds} shared seed IDs ·{" "}
                {rate(compared.sharedPercent)} of active retained seeds. Shared
                IDs can have different grids and returns.
              </p>
              <Table
                label="Exact return alignment"
                headers={[
                  "Exact return",
                  "Active quota",
                  "Baseline quota",
                  "Active draws",
                  "Baseline draws",
                  "Active retained",
                  "Baseline retained",
                  "Active deficit",
                  "Baseline deficit",
                  "Active forecast",
                  "Baseline forecast",
                ]}
              >
                {compared.keys.map((key, index) => (
                  <tr key={key}>
                    <th scope="row">{key}</th>
                    <td>{compared.active.quotas[index] ?? missing}</td>
                    <td>{compared.baseline.quotas[index] ?? missing}</td>
                    <td>{compared.active.candidates.counts[index]}</td>
                    <td>{compared.baseline.candidates.counts[index]}</td>
                    <td>{compared.active.retained.counts[index]}</td>
                    <td>{compared.baseline.retained.counts[index]}</td>
                    <td>{compared.active.deficits[index]}</td>
                    <td>{compared.baseline.deficits[index]}</td>
                    <td>
                      {forecastCount(
                        compared.active.forecast,
                        activeMass.get(key),
                      )}
                    </td>
                    <td>
                      {forecastCount(
                        compared.baseline.forecast,
                        baselineMass.get(key),
                      )}
                    </td>
                  </tr>
                ))}
              </Table>
              <p>
                {missing} indicates an absent quota or a forecast unavailable
                for this model.
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}
