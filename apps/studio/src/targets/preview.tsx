import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "../styles.css";
import "./preview.css";
import { Brand } from "../brand";
import {
  previewScenarios,
  previewSpec,
  previewTransport,
} from "./preview-fixtures";
import type { PreviewScenario } from "./preview-fixtures";
import { TargetsSheet } from "./targets-sheet";
import type { Run } from "./service";

function TargetsPreview() {
  const [scenario, setScenario] = useState<PreviewScenario>("complete");
  const [revision, setRevision] = useState(0);
  const [run, setRun] = useState<Run | null>(null);

  function reset() {
    setRevision((previous) => previous + 1);
    setRun(null);
  }

  return (
    <>
      <header className="studio-header">
        <div className="studio-container header-content targets-preview-header">
          <Brand />
          <div className="targets-preview-tools">
            <label>
              <span>Preview scenario</span>
              <select
                value={scenario}
                onChange={(event) => {
                  const next = previewScenarios.find(
                    ({ name }) => name === event.currentTarget.value,
                  );
                  if (!next) return;
                  setScenario(next.name);
                  reset();
                }}
              >
                {previewScenarios.map(({ name, label }) => (
                  <option value={name} key={name}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="button button-secondary"
              type="button"
              onClick={reset}
            >
              Reset example
            </button>
          </div>
        </div>
      </header>
      <main className="studio-container">
        <p className="targets-preview-note">
          This preview uses small recorded contract examples. Reset or select a
          scenario to try other inputs.
          {scenario === "fixed-plan" &&
            " This scenario has a recorded plan only."}
        </p>
        <TargetsSheet
          game={{
            id: `${scenario}-${revision}`,
            name: "Four-seed pool",
            kind: "example",
          }}
          initialSpec={previewSpec(scenario)}
          transport={previewTransport}
          onGenerated={(_spec, result) => setRun(result)}
        />
        <div className="targets-preview-outcome" role="status">
          {run &&
            (run.lastFillAt === null
              ? `Last generated run retained ${run.retained.count} of ${run.plan.quotas.reduce((sum, count) => sum + count, 0)} seeds. The budget ended before the pool filled.`
              : `Last generated run retained ${run.retained.count} seeds. The pool filled at draw ${run.lastFillAt}.`)}
        </div>
      </main>
    </>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Targets preview root is missing");
createRoot(root).render(
  <StrictMode>
    <TargetsPreview />
  </StrictMode>,
);
