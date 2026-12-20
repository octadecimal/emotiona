import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { checkFeasibility, feasibilityPlan } from "../runs/feasibility-client";
import type { LinesAllocationLedger } from "../model/lines-allocation";
import type { StudioDraft } from "../model/draft";
import type { LinesDraft } from "../model/lines-draft";
import { targetFeasibilityAction } from "./tools-state";

type Report = Awaited<ReturnType<typeof checkFeasibility>>;
type Result =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "error"; message: string }
  | { kind: "complete"; report: Report };

function FeasibilityCheck({
  body,
  independent,
  payoutOnly,
  draft,
}: {
  body: string;
  independent: boolean;
  payoutOnly: boolean;
  draft?: StudioDraft<LinesDraft> | undefined;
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

  const check = useCallback(async () => {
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
  }, [body]);

  const report = result.kind === "complete" ? result.report : null;
  const checking = result.kind === "checking";
  const label = payoutOnly ? "Check payout feasibility" : "Check feasibility";
  useLayoutEffect(() => {
    if (!draft) return;
    const slot = targetFeasibilityAction(draft);
    const action = { label, disabled: checking, onClick: () => void check() };
    slot.set(action);
    return () => {
      if (slot.get() === action) slot.set(undefined);
    };
  }, [draft, label, checking, check]);
  return (
    <section
      aria-labelledby={heading}
      className="studio-preview-card studio-mix-feasibility"
    >
      <div className="studio-payout-feasibility-head">
        <h2 className="ui-heading" id={heading}>
          {payoutOnly ? "Payout feasibility" : "Feasibility"}
        </h2>
        {result.kind === "idle" && (
          <span className="ui-chip studio-payout-feasibility-idle">
            Not checked since last edit
          </span>
        )}
        <button
          type="button"
          className="button button-secondary"
          disabled={checking}
          onClick={() => void check()}
        >
          {label}
        </button>
      </div>
      {payoutOnly && (
        <p>
          This check covers payout support and coverage. Check applied
          composition and patterns under Feature contributions → Round check.
        </p>
      )}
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
            {report.frozen && (
              <p>
                {payoutOnly
                  ? "Exact payout allocation ready for payout-only discovery."
                  : "Exact allocation ready for discovery."}
              </p>
            )}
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
  payoutOnly = false,
  draft,
}: {
  authoring: string;
  ledger: LinesAllocationLedger;
  independent?: boolean;
  payoutOnly?: boolean;
  draft?: StudioDraft<LinesDraft>;
}) {
  const body = `{"draft":${authoring},"plan":${JSON.stringify(feasibilityPlan(ledger))}}`;
  return (
    <FeasibilityCheck
      key={body}
      body={body}
      independent={independent}
      payoutOnly={payoutOnly}
      draft={draft}
    />
  );
}
