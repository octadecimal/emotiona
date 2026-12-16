import { useEffect, useId, useRef, useState } from "react";
import { checkFeasibility, feasibilityPlan } from "./feasibility-client";
import type { LinesAllocationLedger } from "./lines-allocation";

type Report = Awaited<ReturnType<typeof checkFeasibility>>;
type Result =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "error"; message: string }
  | { kind: "complete"; report: Report };

function FeasibilityCheck({
  body,
  independent,
}: {
  body: string;
  independent: boolean;
}) {
  const heading = useId();
  const currentCheck = useRef<AbortController | null>(null);
  const [result, setResult] = useState<Result>({ kind: "idle" });
  useEffect(
    () => () => {
      currentCheck.current?.abort();
      // A hidden Activity keeps its state when the user returns to Targets.
      setResult((previous) =>
        previous.kind === "checking" ? { kind: "idle" } : previous,
      );
    },
    [],
  );

  async function check() {
    currentCheck.current?.abort();
    const request = new AbortController();
    currentCheck.current = request;
    setResult({ kind: "checking" });
    try {
      const report = await checkFeasibility(body, request.signal);
      if (!request.signal.aborted) setResult({ kind: "complete", report });
    } catch (error) {
      if (!request.signal.aborted) {
        setResult({
          kind: "error",
          message:
            error instanceof Error
              ? error.message
              : "Feasibility check failed.",
        });
      }
    }
  }

  const report = result.kind === "complete" ? result.report : null;
  return (
    <section
      aria-labelledby={heading}
      className="studio-preview-card studio-mix-feasibility"
    >
      <div className="studio-preview-actions">
        <h2 id={heading}>Feasibility</h2>
        <button
          type="button"
          disabled={result.kind === "checking"}
          onClick={() => void check()}
        >
          Check feasibility
        </button>
      </div>
      <div role="status">
        {result.kind === "checking" && (
          <p>Checking the current game and targets…</p>
        )}
        {result.kind === "error" && <p>{result.message}</p>}
        {report && (
          <>
            <p>
              {report.method === "enumerated"
                ? independent
                  ? "Checked weighted cell combinations."
                  : "Checked all reel-stop combinations."
                : "Used payout bounds. Some returns still need discovery."}
            </p>
            {report.frozen && <p>Exact allocation ready for discovery.</p>}
            {report.coverage.length > 0 && (
              <details>
                <summary>Export is blocked by missing seed coverage.</summary>
                <ul>
                  {report.coverage.map((message, index) => (
                    <li key={index}>{message}</li>
                  ))}
                </ul>
              </details>
            )}
            {report.blockers.length > 0 && (
              <ul>
                {report.blockers.map((message, index) => (
                  <li key={index}>{message}</li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </section>
  );
}

export function LinesFeasibility({
  authoring,
  ledger,
  independent = false,
}: {
  authoring: string;
  ledger: LinesAllocationLedger;
  independent?: boolean;
}) {
  const body = `{"draft":${authoring},"plan":${JSON.stringify(feasibilityPlan(ledger))}}`;
  return <FeasibilityCheck key={body} body={body} independent={independent} />;
}
