import "@fontsource-variable/inter";
import "../../styles.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { openReelDraft } from "./draft";
import { reelFixtureClient, reelScenarios } from "./fixture-client";
import { ReelDraftEditor } from "./reel-draft-editor";

function ReelDraftFixture() {
  const [scenario, setScenario] =
    useState<keyof typeof reelScenarios>("starter");
  const { spec, forecast, label } = reelScenarios[scenario];
  return (
    <ReelDraftEditor
      key={scenario}
      initial={openReelDraft(spec)}
      initialForecast={forecast}
      initialSource={label}
      fixtureExplicitSupply
      client={reelFixtureClient}
      scenarioControl={
        <label className="reel-draft-scenario">
          Scenario
          <select
            value={scenario}
            onChange={(event) => {
              const value = event.currentTarget.value;
              if (
                value === "starter" ||
                value === "reference" ||
                value === "sampled"
              )
                setScenario(value);
            }}
          >
            <option value={scenario}>{label}</option>
            {Object.entries(reelScenarios)
              .filter(([key]) => key !== scenario)
              .map(([key, { label: name }]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
          </select>
        </label>
      }
    />
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<ReelDraftFixture />);
