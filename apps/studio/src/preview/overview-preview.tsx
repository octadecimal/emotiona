import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "../styles.css";
import { Overview } from "../overview/overview";
import { Brand } from "../views";
import { exampleHistory, overviewRuns } from "./overview-runs";
import "./overview-preview.css";

const runs = Object.values(overviewRuns);
const runLabels = [
  "Initial · 500,000",
  "Tight · 110,000",
  "Below pool · 90,000",
  "Variant · 110,000",
];

function OverviewPreview() {
  const [run, setRun] = useState(overviewRuns.initial);
  const [feedback, setFeedback] = useState("");

  return (
    <>
      <header className="studio-header">
        <div className="studio-container header-content overview-preview-header">
          <Brand />
          <span className="overview-preview-tab" aria-current="page">
            <svg
              viewBox="0 0 20 20"
              width="15"
              height="15"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
            >
              <path d="M2 2h6v6H2zm10 0h6v6h-6zM2 12h6v6H2zm10 0h6v6h-6z" />
            </svg>
            Overview
          </span>
          <label className="overview-preview-picker">
            <span>Example run</span>
            <select
              value={run.id}
              onChange={(event) => {
                const selected = runs.find(
                  (option) => option.id === event.target.value,
                );
                if (selected) {
                  setRun(selected);
                  setFeedback("");
                }
              }}
            >
              {runs.map((run, index) => (
                <option key={run.id} value={run.id}>
                  {runLabels[index]}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>
      <main className="studio-container">
        <Overview
          gameName="Solar Ridge"
          example
          run={run}
          history={exampleHistory}
          onSelectBucket={({ runId, bucketId }) => {
            const bucket = run.buckets.find((item) => item.id === bucketId);
            if (bucket)
              setFeedback(`Selected ${bucket.label} bucket for run ${runId}.`);
          }}
          onRequestEdit={({ runId, field }) => {
            const action =
              field === "budget" ? "Increase budget" : "Reduce pool size";
            setFeedback(`${action} requested for run ${runId}.`);
          }}
        />
      </main>
      <output className="overview-preview-feedback">{feedback}</output>
    </>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Overview preview root is missing");
createRoot(root).render(
  <StrictMode>
    <OverviewPreview />
  </StrictMode>,
);
