import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "../../src/styles.css";
import "./preview.css";
import fixture from "../../../../docs/solar-ridge/reference/runs.json";
import mark from "../../src/emotiona.svg";
import { Landscape } from "../../src/landscape";
import { Playback } from "../../src/playback";
import type { PlaybackRun } from "../../src/playback";

const initial = fixture.runs[0]!;
const tight = fixture.runs[1]!;
const bucketIndices = Uint8Array.from(
  { length: initial.budget },
  (_, offset) => {
    let value = fixture.seed + offset;
    value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
    value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
    const fraction = ((value ^ (value >>> 16)) >>> 0) / 2 ** 32;
    return initial.thresholds.findIndex((threshold) => fraction < threshold);
  },
);
const reference: PlaybackRun = {
  bucketIndices,
  payouts: fixture.payouts,
  quotas: fixture.quotas,
  startingSeed: fixture.seed,
  targetRtp: fixture.rtpPercent,
  bucketLabels: [
    "0×",
    "<1×",
    "1–2×",
    "2–5×",
    "5–10×",
    "10–20×",
    "20–50×",
    "50–100×",
    "100×+",
  ],
};
const scenarios: readonly { label: string; run: PlaybackRun }[] = [
  { label: "Initial run · 500,000 draws", run: reference },
  {
    label: "Tighter budget · 110,000 draws",
    run: {
      ...reference,
      bucketIndices: bucketIndices.subarray(0, tight.budget),
    },
  },
  {
    label: "Small trace · 6 draws",
    run: {
      bucketIndices: [0, 1, 1, 0, 1, 0],
      payouts: [0, 2],
      quotas: [2, 1],
      startingSeed: 100,
      targetRtp: 200 / 3,
    },
  },
];

function Preview() {
  const [scenario, setScenario] = useState(0);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const recovery = useRef<HTMLHeadingElement>(null);
  const { run } = scenarios[scenario]!;

  useEffect(() => {
    if (recoveryOpen) recovery.current?.focus();
  }, [recoveryOpen]);

  function selectScenario(index: number) {
    setScenario(index);
    setRecoveryOpen(false);
  }

  return (
    <>
      <header className="studio-header">
        <div className="studio-container header-content playback-preview-header">
          <div className="brand">
            <img src={mark} width="28" height="28" alt="" /> Emotiona
          </div>
          <label className="playback-preview-picker">
            <span>Example run</span>
            <select
              value={scenario}
              onChange={(event) =>
                selectScenario(Number(event.currentTarget.value))
              }
            >
              {scenarios.map(({ label }, index) => (
                <option key={label} value={index}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>
      <main className="studio-container workspace">
        <section className="landscape-frame workspace-frame">
          <Landscape />
          <div className="workspace-identity">
            <div className="workspace-title">
              <h1>Solar Ridge</h1>
              <span className="example-badge">Example</span>
            </div>
            <p>
              Seed {run.startingSeed.toLocaleString("en-US")} ·{" "}
              {scenario === 2 ? "Explicit quotas" : "Fitted quotas"}
            </p>
          </div>
        </section>
        {recoveryOpen && (
          <section className="workspace-card playback-preview-recovery">
            <h2 ref={recovery} tabIndex={-1}>
              Candidate budget
            </h2>
            <p>
              Increase the budget to 500,000 draws with the same starting seed
              and quotas.
            </p>
            <button
              type="button"
              className="button button-primary"
              onClick={() => selectScenario(0)}
            >
              Use 500,000 draws
            </button>
          </section>
        )}
        <Playback
          key={scenario}
          run={run}
          onRecover={() => setRecoveryOpen(true)}
        />
      </main>
    </>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Playback preview root is missing");
createRoot(root).render(
  <StrictMode>
    <Preview />
  </StrictMode>,
);
