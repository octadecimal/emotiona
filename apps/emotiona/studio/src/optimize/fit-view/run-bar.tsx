import { Panel } from "@slotbench/ui/panel";
export function RunBar({
  progress,
  title,
  phase,
  evalsPerSecond,
  detail,
  note,
}: {
  progress: number;
  title: string;
  phase: string;
  evalsPerSecond: number | undefined;
  detail: string | undefined;
  note: string;
}) {
  const percent = Math.round(progress);
  return (
    <Panel className="opt-run-bar" aria-label="Run progress">
      <div className="opt-run-bar-top">
        <div className="opt-run-bar-meta">
          <strong>{title}</strong>
          {evalsPerSecond !== undefined && (
            <span className="ui-label">
              {evalsPerSecond.toLocaleString("en-US")} evals/s
            </span>
          )}
          <span className="ui-label">{phase}</span>
          {detail && <span className="ui-label">{detail}</span>}
        </div>
        <span className="opt-run-bar-pct">{percent}%</span>
      </div>
      <div
        className="ui-progress"
        role="progressbar"
        aria-label="Search progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <i style={{ width: `${percent}%` }} />
      </div>
      <p className="opt-run-bar-note">{note}</p>
    </Panel>
  );
}
