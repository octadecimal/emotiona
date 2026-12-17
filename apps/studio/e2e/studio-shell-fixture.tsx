import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "../src/styles.css";
import vectors from "../../../crates/emotiona-contract/tests/fixtures/lines-v1.json";
import seeded from "../../../crates/emotiona-contract/tests/fixtures/seeded-cap-v1.json";
import { readRound, readSnapshot } from "../src/round-contract/consumer";
import { RoundPlayer } from "../src/round-player/player";
import { readPlayback } from "../src/round-player/source";
import { useStudioValue } from "../src/studio-preview/draft";
import {
  StudioPreviewEntry,
  StudioPreviewHost,
} from "../src/studio-preview/host";
import type {
  EditorProps,
  StudioRegistry,
} from "../src/studio-preview/registry";

const snapshot = readSnapshot(vectors.snapshot);
const [win] = vectors.rounds.map((round) => readRound(round, snapshot));
const grid = win?.events.find(
  (event) => event.payload.kind === "grid-revealed",
)?.payload;
if (!win || grid?.kind !== "grid-revealed")
  throw new Error("Expected the winning Lines vector");
const columns = grid.columns;
const startingAward = snapshot.definition.awards.find(
  (award) => award.symbolId === "amber" && award.count === 3,
);
if (!startingAward) throw new Error("Expected a three-match Amber award");

interface FixtureDraft {
  readonly amount: string;
  readonly locked: boolean;
}

function decode(input: unknown): FixtureDraft {
  if (
    typeof input !== "object" ||
    input === null ||
    !("amount" in input) ||
    typeof input.amount !== "string" ||
    !/^[1-9]\d{0,19}$/u.test(input.amount) ||
    BigInt(input.amount) > 18_446_744_073_709_551_615n ||
    !("locked" in input) ||
    typeof input.locked !== "boolean"
  )
    throw new Error("Invalid test award");
  return { amount: input.amount, locked: input.locked };
}

const starter = { amount: startingAward.amount.toString(), locked: false };
const labels: Readonly<Record<string, string>> = {
  amber: "Amber",
  blue: "Blue",
  coral: "Coral",
};

function SampleGrid({ draft, inspect }: EditorProps<FixtureDraft>) {
  const selected = useStudioValue(draft.selection);
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(5, minmax(0, 1fr))",
        gap: "0.25rem",
        margin: "1rem 0",
      }}
    >
      {[0, 1, 2].flatMap((row) =>
        columns.map((column, reel) => {
          const id = column[row];
          if (!id) throw new Error("Missing vector cell");
          return (
            <button
              key={`${reel}:${row}`}
              type="button"
              aria-label={labels[id]}
              aria-pressed={selected?.id === id}
              style={{
                minWidth: 0,
                fontSize: "clamp(0.65rem, 2.2vw, 1rem)",
                paddingInline: 0,
              }}
              onClick={() => inspect({ kind: "symbol", id })}
            >
              {labels[id]}
            </button>
          );
        }),
      )}
    </div>
  );
}

function useSampleEstimate({ draft }: EditorProps<FixtureDraft>) {
  useEffect(() => {
    const revision = draft.revision.get();
    if (revision.id === 0) draft.recordEstimate(revision);
  }, [draft]);
}

function Game(props: EditorProps<FixtureDraft>) {
  useSampleEstimate(props);
  const { draft, openStage } = props;
  return (
    <div className="studio-preview-card">
      <h2>Game overview</h2>
      <p>5 × 3 · {snapshot.definition.lines.length} lines</p>
      <SampleGrid {...props} />
      <div className="studio-preview-actions">
        <button type="button" onClick={() => openStage("targets")}>
          Edit payout mix
        </button>
        <button
          type="button"
          onClick={() => {
            const edit = draft.beginEdit("Edit Amber award");
            edit.update((current) => ({ ...current, amount: "1750000" }));
            edit.update((current) => ({ ...current, locked: true }));
            edit.commit();
          }}
        >
          Edit award and lock
        </button>
      </div>
    </div>
  );
}

function Targets(props: EditorProps<FixtureDraft>) {
  useSampleEstimate(props);
  return (
    <div className="studio-preview-card">
      <h2>Planned payout mix</h2>
      <p>Lines test draft</p>
      <button
        type="button"
        onClick={() => props.inspect({ kind: "symbol", id: "amber" })}
      >
        Inspect Amber
      </button>
    </div>
  );
}

function Inspector({ draft }: EditorProps<FixtureDraft>) {
  const selection = useStudioValue(draft.selection);
  const { value } = useStudioValue(draft.revision);
  return selection ? (
    <>
      <h3>{labels[selection.id]}</h3>
      {selection.id === "amber" && (
        <p>
          {Number(value.amount) / 1_000_000}× ·{" "}
          {value.locked ? "Locked" : "Unlocked"}
        </p>
      )}
    </>
  ) : (
    <p>Select a symbol to inspect it.</p>
  );
}

function MathPanel({ draft }: EditorProps<FixtureDraft>) {
  const stale = useStudioValue(draft.estimatesStale);
  return <p>{stale ? "Stale" : "Known winning round · 2.75×"}</p>;
}

function Issues() {
  return <p>Verified export is unavailable in the test registry.</p>;
}

function Jobs() {
  return <p>No jobs.</p>;
}

const selectedRound = readPlayback({
  kind: "selected",
  protocol: "seeded-v1",
  round: seeded,
  // Explicit test data for the overlay contract. The Rust fixture contains only the credit ledger.
  recordedAwards: {
    "base-pay": {
      gridSequence: 7,
      positions: [
        [2, 1],
        [4, 0],
      ],
    },
  },
});

function Preview() {
  return <RoundPlayer playback={selectedRound} />;
}

function Fixture() {
  const [game, setGame] = useState(true);
  const [targets, setTargets] = useState(true);
  const gameName =
    new URLSearchParams(window.location.search).get("name") ||
    "Midnight Valley";
  const registry: StudioRegistry<FixtureDraft> = {
    capabilities: new Set([
      ...(game ? ["lines"] : []),
      ...(targets ? ["mix"] : []),
    ]),
    decode,
    modes: () => [{ id: snapshot.definition.modeId, label: "Base game" }],
    contextualHelp: true,
    sources: [
      {
        id: "lines-template",
        name: gameName,
        label: "From template",
        kind: "template",
        input: () => starter,
      },
      {
        id: "lines-quick",
        name: gameName,
        label: "Quick start",
        kind: "quick",
        input: () => starter,
      },
      {
        id: "lines-custom",
        name: gameName,
        label: "Create custom",
        kind: "custom",
        input: () => starter,
      },
    ],
    editors: {
      game: { requires: ["lines"], View: Game },
      targets: { requires: ["mix"], View: Targets },
    },
    panels: {
      inspector: Inspector,
      preview: Preview,
      math: MathPanel,
      issues: Issues,
      jobs: Jobs,
    },
    issueCount: () => 1,
  };
  return (
    <>
      <StudioPreviewHost
        registry={registry}
        viewer="lines-vector-test"
        entryPath="/e2e/studio-shell.html"
      >
        <main className="studio-preview studio-preview-start">
          <h1>Studio shell test</h1>
          <StudioPreviewEntry />
        </main>
      </StudioPreviewHost>
      <div
        className="studio-preview-actions"
        aria-label="Test capabilities"
        style={{ paddingBottom: "4.5rem" }}
      >
        <button type="button" onClick={() => setGame(!game)}>
          {game ? "Withdraw Game capability" : "Restore Game capability"}
        </button>
        <button type="button" onClick={() => setTargets(!targets)}>
          {targets
            ? "Withdraw Targets capability"
            : "Restore Targets capability"}
        </button>
      </div>
    </>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Studio shell test root is missing");
createRoot(root).render(
  <StrictMode>
    <Fixture />
  </StrictMode>,
);
