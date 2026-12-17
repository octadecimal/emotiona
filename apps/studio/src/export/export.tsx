import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  GenerationEvidenceError,
  GenerationOwnerError,
  GenerationRequestError,
  generationMessage,
  readGenerationInput,
} from "../generation/client";
import {
  readRunDraft,
  type RunDraftIdentity,
} from "../generation/draft-identity";
import { DraftNotice } from "../generation/draft-notice";
import { payoutRange } from "../generation/report";
import { useGenerationSelection } from "../generation/selection";
import type { SavedGenerationRun } from "../generation/selection";
import { maximumReturnLabels } from "../round-contract/maximum-return";
import type { EditorProps } from "../studio-preview/registry";
import type { LinesDraft } from "../studio-preview/lines-draft";
import { multiplier } from "../targets/live-mix-display";
import { downloadPackage, percentage, reviewRun } from "./client";
import type { PackageKind, Readiness, Supplements } from "./client";
import { JsonPreview, RoundFile, RoundReplay } from "./round";
import "./export.css";

const views = ["Readiness", "Package", "Round replay"] as const;
const kinds = [
  { id: "verified", label: "Verified" },
  { id: "development", label: "Development" },
] as const;
const supplementOptions = [
  { id: "mathReport", label: "Math report" },
  { id: "replayEvidence", label: "Replay evidence" },
] as const;

export function Export({ draft, stage, openStage }: EditorProps<LinesDraft>) {
  const selection = useGenerationSelection();
  if (stage !== "export") return null;
  const run = selection?.current;
  return (
    <div className="studio-export-flow">
      <div className="studio-preview-card">
        <label className="studio-export-field">
          Generation run
          <select
            value={run?.id ?? ""}
            onChange={(event) => {
              const id = event.currentTarget.value;
              selection?.select(
                selection.saved.find((saved) => saved.id === id) ?? null,
              );
            }}
          >
            <option value="">Select a retained run</option>
            {selection?.saved.map(({ id }) => (
              <option key={id} value={id}>
                Run {id.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {selection && run ? (
        <ReviewRun
          key={`${selection.owner}/${run.id}/${run.inputDigest}/${run.resultDigest}`}
          run={run}
          owner={selection.owner}
          draft={draft}
        />
      ) : (
        <section className="studio-preview-card">
          <h2>Readiness</h2>
          <p>Select a retained Generation run to review its export evidence.</p>
          <button type="button" onClick={() => openStage("generate")}>
            Go to Generate
          </button>
        </section>
      )}
    </div>
  );
}

function ReviewRun({
  draft,
  run,
  owner,
}: {
  draft: EditorProps<LinesDraft>["draft"];
  run: SavedGenerationRun;
  owner: string;
}) {
  const [state, setState] = useState<
    { data: Readiness } | { error: string } | null
  >(null);
  const [attempt, setAttempt] = useState(0);
  const [input, setInput] = useState<RunDraftIdentity | null>();
  useEffect(() => {
    const controller = new AbortController();
    void readGenerationInput(run.id, controller.signal)
      .then((artifact) =>
        artifact.digest === run.inputDigest
          ? readRunDraft(artifact.data)
          : null,
      )
      .catch(() => null)
      .then((identity) => {
        if (!controller.signal.aborted) setInput(identity);
      });
    void reviewRun(run, owner, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setState({ data });
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setState({ error: generationMessage(error) });
      },
    );
    return () => controller.abort();
  }, [run, owner, attempt]);
  if (state && "data" in state)
    return (
      <>
        {input === undefined ? (
          <p className="studio-preview-card" role="status">
            Checking this run against the current draft…
          </p>
        ) : (
          <DraftNotice
            draft={draft}
            frozen={{
              mathHash: state.data.mathHash,
              payoutPlan:
                input?.mathHash === state.data.mathHash
                  ? input.payoutPlan
                  : null,
            }}
          />
        )}
        <RunEvidence
          review={state.data}
          run={run}
          owner={owner}
          invalidate={(error) => setState({ error })}
        />
      </>
    );
  return (
    <section className="studio-preview-card">
      <h2>Readiness</h2>
      {state ? (
        <>
          <p role="alert">
            <strong>Export blocked.</strong> {state.error}
          </p>
          <button
            type="button"
            onClick={() => {
              setState(null);
              setAttempt(attempt + 1);
            }}
          >
            Recheck run
          </button>
        </>
      ) : (
        <p role="status">Checking frozen run evidence…</p>
      )}
    </section>
  );
}

function RunEvidence({
  review,
  run,
  owner,
  invalidate,
}: {
  review: Readiness;
  run: SavedGenerationRun;
  owner: string;
  invalidate: (message: string) => void;
}) {
  const [view, setView] = useState<(typeof views)[number]>("Readiness");
  const [kind, setKind] = useState<PackageKind>(
    review.blocked.verified === null ? "verified" : "development",
  );
  const [options, setOptions] = useState<Supplements>({
    mathReport: true,
    replayEvidence: true,
  });
  const [status, setStatus] = useState<{ message: string; failed: boolean }>();
  const [pending, setPending] = useState(false);
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => request.current?.abort(), []);

  async function startDownload() {
    if (request.current || review.blocked[kind] !== null) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setStatus(undefined);
    try {
      await downloadPackage(run, owner, kind, options, controller.signal);
      if (!controller.signal.aborted)
        setStatus({ message: "Package download started.", failed: false });
    } catch (error) {
      if (!controller.signal.aborted) {
        const message = generationMessage(error);
        if (
          error instanceof GenerationEvidenceError ||
          error instanceof GenerationOwnerError ||
          (error instanceof GenerationRequestError &&
            [401, 403, 404, 409, 422].includes(error.status))
        )
          invalidate(message);
        else setStatus({ message, failed: true });
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return (
    <>
      <div className="studio-preview-card studio-export-toolbar">
        <p>
          Revision {review.revision?.slice(0, 8) ?? "unsaved"} · Math{" "}
          <code>{review.mathHash.slice(0, 12)}</code> · Frozen payout plan{" "}
          <code>{review.planHash.slice(0, 12)}</code>
        </p>
        <nav aria-label="Export views" className="studio-export-controls">
          {views.map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={view === name}
              onClick={() => setView(name)}
            >
              {name}
            </button>
          ))}
        </nav>
      </div>
      <div className="studio-export-work">
        <div className="studio-export-flow">
          {view === "Readiness" && <Checks review={review} />}
          {view === "Package" && (
            <PackageFiles
              run={run}
              owner={owner}
              review={review}
              kind={kind}
              options={options}
              onReplay={() => setView("Round replay")}
            />
          )}
          {view === "Round replay" && (
            <RoundReplay run={run} owner={owner} review={review} />
          )}
        </div>
        <aside
          className="studio-preview-card studio-export-settings"
          aria-label="Export settings"
        >
          <h2>Export settings</h2>
          <fieldset disabled={pending}>
            <legend>Package type</legend>
            {kinds.map(({ id, label }) => {
              const blocked = review.blocked[id] !== null;
              const checked = kind === id && !blocked;
              const descriptionId = `export-kind-${id}-desc`;
              return (
                <div
                  key={id}
                  className={`studio-export-choice${checked ? " active" : ""}`}
                  data-disabled={blocked ? "true" : undefined}
                >
                  <label>
                    <input
                      type="radio"
                      name="export-kind"
                      value={id}
                      disabled={blocked}
                      checked={checked}
                      aria-describedby={descriptionId}
                      onChange={() => setKind(id)}
                    />
                    <strong>{label}</strong>
                  </label>
                  <small id={descriptionId}>
                    {id === "verified"
                      ? "Requires all mandatory checks."
                      : "Integration testing with disclosed gaps."}
                  </small>
                </div>
              );
            })}
          </fieldset>
          <fieldset disabled={pending || review.blocked[kind] !== null}>
            <legend>Optional files</legend>
            {supplementOptions.map(({ id, label }) => (
              <label key={id}>
                <input
                  type="checkbox"
                  checked={options[id]}
                  onChange={(event) =>
                    setOptions({
                      ...options,
                      [id]: event.currentTarget.checked,
                    })
                  }
                />
                {label}
              </label>
            ))}
          </fieldset>
          {review.blocked[kind] === null && kind === "development" && (
            <p>
              For development use. The manifest discloses any distinct-seed
              shortfall.
            </p>
          )}
          <button
            className="studio-export-primary"
            type="button"
            disabled={pending || review.blocked[kind] !== null}
            onClick={() => void startDownload()}
          >
            {pending ? "Verifying package…" : "Verify and download"}
          </button>
          {pending && (
            <p role="status">The server is checking the serialized package.</p>
          )}
          {status && (
            <p role={status.failed ? "alert" : "status"}>{status.message}</p>
          )}
        </aside>
      </div>
    </>
  );
}

function Check({
  label,
  result,
  ok = true,
  children,
}: {
  label: string;
  result: string;
  ok?: boolean;
  children: ReactNode;
}) {
  return (
    <details className="studio-export-check" data-ok={ok ? "true" : "false"}>
      <summary>
        <i className="studio-export-dot" aria-hidden="true" />
        <strong>{label}</strong>
        <span>{result}</span>
      </summary>
      <div>{children}</div>
    </details>
  );
}

const diversityLabels = {
  distinctSeeds: "distinct seeds",
  grids: "grids",
  patterns: "patterns",
  experiences: "experiences",
} as const;
const diversityKeys = [
  "distinctSeeds",
  "grids",
  "patterns",
  "experiences",
] as const;

function Checks({ review }: { review: Readiness }) {
  const { blocked, shortfalls, rounds } = review;
  const verifiedReady = blocked.verified === null;
  return (
    <section className="studio-preview-card">
      <div className="studio-export-seal-head">
        <span
          className={`studio-export-seal${verifiedReady ? "" : " attention"}`}
          aria-hidden="true"
        >
          {verifiedReady ? "✓" : "!"}
        </span>
        <div>
          <h2>Readiness</h2>
          <p>
            Checks apply to this run’s frozen payout plan and resolved
            definition.
          </p>
        </div>
      </div>
      <dl className="studio-export-kpis" aria-hidden="true">
        <div>
          <dt>Weighted RTP</dt>
          <dd>{percentage(review.assignedRtp)}</dd>
        </div>
        <div>
          <dt>Hit rate</dt>
          <dd>{percentage(review.assignedHitRate)}</dd>
        </div>
        <div>
          <dt>Seeds</dt>
          <dd>{rounds.length.toLocaleString()}</dd>
        </div>
      </dl>
      <p
        className="studio-export-result"
        data-blocked={blocked.verified !== null}
      >
        {blocked.verified === null
          ? "Mandatory checks passed."
          : blocked.development === null
            ? "Development only. Distinct seeds fall short."
            : "Both package types are blocked."}
      </p>
      <Check
        label="Exact payout mix"
        result={review.coverageComplete ? "100% covered" : "Uncovered payout"}
        ok={review.coverageComplete}
      >
        <p>
          {percentage(review.retainedMass)} of required probability is
          represented. Every positive payout allocation needs a retained round.
        </p>
        {!!review.missingPayouts.length && (
          <p>
            Uncovered payouts:{" "}
            {review.missingPayouts
              .map((payout) => multiplier(BigInt(payout)))
              .join(", ")}
            .
          </p>
        )}
      </Check>
      <Check
        label="RTP and hit rate"
        result={`${percentage(review.assignedRtp)} · ${percentage(review.assignedHitRate)}`}
        ok={review.coverageComplete}
      >
        <p>
          Planned RTP {percentage(review.plannedRtp)}. Planned hit rate{" "}
          {percentage(review.plannedHitRate)}.
        </p>
        {!review.coverageComplete && (
          <p>These weighted results cover only the retained outcomes.</p>
        )}
      </Check>
      <Check
        label="Mandatory diversity"
        result={
          shortfalls.length ? `${shortfalls.length} shortfalls` : "Complete"
        }
        ok={shortfalls.length === 0}
      >
        {shortfalls.length ? (
          <ul>
            {shortfalls.map(({ scope, lower, upper, actual, required }) => (
              <li key={`${scope}-${lower}-${upper}`}>
                {payoutRange(BigInt(lower), BigInt(upper))} ({scope}) ·{" "}
                {diversityKeys
                  .filter((key) => actual[key] < required[key])
                  .map(
                    (key) =>
                      `${actual[key]} of ${required[key]} required ${diversityLabels[key]}`,
                  )
                  .join(", ")}
              </li>
            ))}
          </ul>
        ) : (
          <p>All required seed, grid, pattern and experience minima are met.</p>
        )}
      </Check>
      <Check
        label="Deterministic replay"
        result={`${rounds.length} reproduced`}
        ok={rounds.length > 0}
      >
        <p>
          The server replayed the frozen run and matched the retained result.
        </p>
      </Check>
      <Check
        label="Maximum return"
        result={
          review.maximum === null
            ? "No retained rounds"
            : multiplier(BigInt(review.maximum))
        }
        ok={review.maximum !== null}
      >
        <p>
          {review.maximumReturnPolicy
            ? `${maximumReturnLabels[review.maximumReturnPolicy.kind]} · Threshold`
            : "Configured cap"}{" "}
          {multiplier(BigInt(review.cap))}.
        </p>
      </Check>
      <Check
        label="Package integrity"
        result={
          blocked.development === null ? "Checked on download" : "Blocked"
        }
        ok={blocked.development === null}
      >
        {blocked.development === null ? (
          <p>The server writes and reopens the archive before releasing it.</p>
        ) : (
          <p>{blocked.development}</p>
        )}
      </Check>
    </section>
  );
}

function PackageFiles({
  run,
  owner,
  review,
  kind,
  options,
  onReplay,
}: {
  run: SavedGenerationRun;
  owner: string;
  review: Readiness;
  kind: PackageKind;
  options: Supplements;
  onReplay: () => void;
}) {
  const [selected, setSelected] = useState("manifest.json");
  const odds = {
    totalMass: review.retainedMass,
    hitRate: review.assignedHitRate,
    rtp: review.assignedRtp,
    roundCount: review.rounds.length,
  };
  const files = [
    {
      name: "definition.json",
      description: "Resolved definition",
      value: review.definition,
    },
    {
      name: "targets.json",
      description: "Frozen payout allocation, settings and checkpoint",
      value: review.targets,
    },
    {
      name: "pool.ndjson",
      description: "First five weighted records",
      value: review.samplePool,
    },
    {
      name: "events.ndjson",
      description: "Sample retained round",
      value: null,
    },
  ];
  if (options.mathReport)
    files.push({
      name: "math-report.json",
      description: "Math report field summary",
      value: { odds, payoutWeights: review.payoutWeights },
    });
  if (options.replayEvidence)
    files.push({
      name: "replay-evidence.json",
      description: "Replay evidence field summary",
      value: {
        roundCount: review.rounds.length,
        checkpointSha256: review.checkpointSha256,
      },
    });
  const eventCapabilities = review.requiredEventCapabilities;
  files.unshift({
    name: "manifest.json",
    description: "Manifest field summary",
    value: {
      version:
        eventCapabilities === null
          ? null
          : review.retentionPolicy === "per-bucket"
            ? 8
            : eventCapabilities.length > 0
              ? 7
              : review.targets.diversityFits
                ? 6
                : review.distributionHash
                  ? 5
                  : review.maximumReturnPolicy
                    ? 4
                    : options.mathReport || options.replayEvidence
                      ? 3
                      : 2,
      ...(eventCapabilities?.length && {
        requiredEventCapabilities: eventCapabilities,
      }),
      kind,
      origin: {
        runId: run.id,
        revisionId: review.revision,
        inputDigest: run.inputDigest,
        resultDigest: run.resultDigest,
      },
      mathHash: review.mathHash,
      planHash: review.planHash,
      runHash: review.runHash,
      ...(review.distributionHash && {
        distributionHash: review.distributionHash,
      }),
      odds,
      ...(review.maximumReturnPolicy && {
        maximumReturn: { policy: review.maximumReturnPolicy },
      }),
      seedShortfalls: kind === "development" ? review.developmentGaps : [],
      files: files.map(({ name }) => name),
    },
  });
  const file = files.find(({ name }) => name === selected) ?? files[0];
  return (
    <section className="studio-preview-card">
      <h2>Package</h2>
      <label className="studio-export-field">
        Package file
        <select
          value={file?.name}
          onChange={(event) => setSelected(event.currentTarget.value)}
        >
          {files.map(({ name }) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <p>{file?.description}</p>
      {file?.name === "events.ndjson" ? (
        <>
          <button type="button" onClick={onReplay}>
            Step through a round
          </button>
          <RoundFile run={run} owner={owner} review={review} />
        </>
      ) : (
        <JsonPreview value={file?.value} />
      )}
    </section>
  );
}
