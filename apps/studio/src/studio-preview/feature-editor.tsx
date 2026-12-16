import { useEffect, useState } from "react";
import { freeSpinsFields } from "../round-contract/free-spins";
import type { FreeSpinsConfig } from "../round-contract/free-spins";
import { maxCellWeight } from "../round-contract/independent";
import { resolveLines } from "../round-contract/resolution";
import { useStudioValue } from "./draft";
import type { StudioDraft } from "./draft";
import { FeatureTest } from "./feature-test";
import { linesAuthoringJson } from "./lines-draft";
import type { LinesDraft } from "./lines-draft";
import { cellWeightRows } from "./reel-source";
import { classicWinRules } from "./win-rules-editor";
import "./features.css";

const views = ["Flow", "Rules", "Test"] as const;
const stepIds = [
  "paid",
  "entry",
  "feature",
  "multiplier",
  "retrigger",
  "settle",
] as const;
type Step = (typeof stepIds)[number];
type Field = keyof typeof freeSpinsFields;

function MathIdentity({ value }: { value: LinesDraft }) {
  const [hash, setHash] = useState("");
  useEffect(() => {
    let current = true;
    void resolveLines(linesAuthoringJson(value)).then(
      ({ mathHash }) => {
        if (current) setHash(mathHash);
      },
      () => {
        if (current) setHash("Unavailable");
      },
    );
    return () => {
      current = false;
    };
  }, [value]);
  return (
    <p className="studio-feature-identity">
      Math hash <output aria-label="Math hash">{hash || "Resolving…"}</output>
    </p>
  );
}

function steps(config: FreeSpinsConfig, name: string, overridden: boolean) {
  return {
    paid: ["Base game", "Evaluate and credit the paid spin."],
    entry: [
      "Entry trigger",
      `${config.entryThreshold}+ ${name} symbols award ${config.initialSpins} free spins.`,
    ],
    feature: [
      "Free Spins",
      overridden
        ? "Draw from feature weights. Consume one spin before each draw."
        : "Use the Base game source. Consume one spin before each draw.",
    ],
    multiplier: [
      "Win multiplier",
      `Begin at ${config.initialMultiplier}×. Credit with the current multiplier, then add ${config.multiplierIncrement}× for the next spin.`,
    ],
    retrigger: [
      "Retrigger",
      `${config.retriggerThreshold}+ ${name} symbols add ${config.retriggerSpins} spins after crediting wins.`,
    ],
    settle: [
      "Round ends",
      "After checking for a retrigger, exit when no spins remain.",
    ],
  } as const;
}

export function FeatureEditor({ draft }: { draft: StudioDraft<LinesDraft> }) {
  const { id, value } = useStudioValue(draft.revision);
  const [view, setView] = useState<(typeof views)[number]>("Flow");
  const [selected, setSelected] = useState<Step>("entry");
  const [error, setError] = useState("");
  const config = value.freeSpins;
  const symbols = value.symbols.filter(({ enabled }) => enabled);

  function edit(label: string, change: (current: LinesDraft) => unknown) {
    setError("");
    try {
      draft.edit(label, change);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not update Free Spins.",
      );
    }
  }

  if (!config) {
    const symbol = symbols.find(({ id }) => id === "star") ?? symbols[0];
    const topology = value.winRules?.layout !== undefined;
    return (
      <section className="studio-preview-card studio-features">
        <h2>Features</h2>
        <p>
          {topology
            ? "Free Spins require the classic 5×3 grid. Change the layout in Win Rules first."
            : "Add Free Spins to the paid round and configure how they start, retrigger and settle."}
        </p>
        <div className="studio-preview-actions">
          <button
            type="button"
            disabled={!symbol || topology}
            onClick={() => {
              if (!symbol) return;
              setView("Flow");
              edit("Enable Free Spins", (current) => ({
                ...current,
                winRules: current.winRules ?? classicWinRules,
                freeSpins: {
                  modeId: "free-spins",
                  symbolId: symbol.id,
                  entryThreshold: 3,
                  retriggerThreshold: 3,
                  initialSpins: 2,
                  retriggerSpins: 3,
                  initialMultiplier: 1,
                  multiplierIncrement: 1,
                },
              }));
            }}
          >
            Enable Free Spins
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
      </section>
    );
  }

  const definition = steps(
    config,
    symbols.find(({ id }) => id === config.symbolId)?.name ?? config.symbolId,
    value.featureWeights !== undefined,
  );
  const fields: readonly Field[] =
    selected === "entry"
      ? ["entryThreshold", "initialSpins"]
      : selected === "multiplier"
        ? ["initialMultiplier", "multiplierIncrement"]
        : selected === "retrigger"
          ? ["retriggerThreshold", "retriggerSpins"]
          : [];

  return (
    <section className="studio-preview-card studio-features">
      <header>
        <h2>Free Spins</h2>
        <div
          className="studio-preview-actions"
          role="group"
          aria-label="Feature views"
        >
          {views.map((name) => (
            <button
              type="button"
              key={name}
              aria-pressed={view === name}
              onClick={() => {
                setError("");
                setView(name);
              }}
            >
              {name}
            </button>
          ))}
        </div>
      </header>
      {view === "Test" ? (
        <FeatureTest key={`test-${id}`} value={value} />
      ) : (
        <div className="studio-feature-work">
          <ol
            className={`studio-feature-steps studio-feature-${view.toLowerCase()}`}
            aria-label={
              view === "Flow" ? "Feature flow" : "Ordered feature rules"
            }
          >
            {stepIds.map((step) => (
              <li key={step} data-step={step}>
                <button
                  type="button"
                  aria-pressed={selected === step}
                  onClick={() => {
                    setError("");
                    setSelected(step);
                  }}
                >
                  <strong>{definition[step][0]}</strong>
                  <span>{definition[step][1]}</span>
                </button>
              </li>
            ))}
          </ol>
          <section
            className="studio-feature-properties"
            aria-label="Feature properties"
          >
            <h3>{definition[selected][0]}</h3>
            {fields.length > 0 && (
              <form
                key={`${id}-${selected}`}
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  const settings = Object.fromEntries(
                    fields.map((key) => [key, Number(form.get(key))]),
                  );
                  const trigger = form.get("symbolId");
                  edit(
                    `Edit Free Spins ${definition[selected][0].toLowerCase()}`,
                    (current) => ({
                      ...current,
                      freeSpins: {
                        ...config,
                        ...settings,
                        ...(typeof trigger === "string" && {
                          symbolId: trigger,
                        }),
                      },
                    }),
                  );
                }}
              >
                {selected === "entry" && (
                  <label>
                    Trigger symbol
                    <select name="symbolId" defaultValue={config.symbolId}>
                      {symbols.map(({ id, name }) => (
                        <option key={id} value={id}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {fields.map((key) => {
                  const { label, min, max } = freeSpinsFields[key];
                  return (
                    <label key={key}>
                      {label}
                      <input
                        required
                        name={key}
                        type="number"
                        step={1}
                        min={min}
                        max={max}
                        defaultValue={config[key]}
                      />
                    </label>
                  );
                })}
                <div className="studio-preview-actions">
                  <button>Apply rule</button>
                </div>
              </form>
            )}
            {selected === "feature" && (
              <FeatureDistribution key={id} value={value} edit={edit} />
            )}
            {fields.length === 0 && selected !== "feature" && (
              <p>{definition[selected][1]}</p>
            )}
            {selected === "multiplier" && (
              <p>
                Spin scope holds the current multiplier. Feature scope holds the
                next multiplier.
              </p>
            )}
            {(selected === "feature" || selected === "retrigger") && (
              <p>Feature scope holds the remaining spins counter.</p>
            )}
            {selected === "settle" && (
              <p>
                The running total covers the paid spin and every feature spin in
                this round.
              </p>
            )}
          </section>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <MathIdentity key={`math-${id}`} value={value} />
      <div className="studio-preview-actions">
        <button
          type="button"
          onClick={() =>
            edit("Disable Free Spins", (current) => {
              const next = { ...current };
              delete next.freeSpins;
              delete next.featureWeights;
              return next;
            })
          }
        >
          Disable Free Spins
        </button>
      </div>
    </section>
  );
}

function FeatureDistribution({
  value,
  edit,
}: {
  value: LinesDraft;
  edit: (label: string, change: (current: LinesDraft) => unknown) => void;
}) {
  const weights = value.featureWeights;
  const weighted = weights !== undefined || value.source === "independent";
  const rows = weights ?? cellWeightRows(value);
  return (
    <>
      <p>Symbols, paytable, paylines and Win Rules inherit from Base game.</p>
      <p>
        {weights
          ? "Feature override · Independent cell weights"
          : weighted
            ? "Inherited · Independent cell weights"
            : "Inherited · Cyclic reel strips"}
      </p>
      {weighted ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            edit("Edit Free Spins weights", (current) => ({
              ...current,
              featureWeights: rows.map(([id]) => [id, Number(form.get(id))]),
            }));
          }}
        >
          <div className="studio-feature-weights">
            {rows.map(([id, weight]) => (
              <label key={id}>
                {value.symbols.find((symbol) => symbol.id === id)?.name}
                <input
                  type="number"
                  name={id}
                  min={0}
                  max={maxCellWeight}
                  step={1}
                  defaultValue={weight}
                  required
                  readOnly={!weights}
                />
              </label>
            ))}
          </div>
          {weights && (
            <div className="studio-preview-actions">
              <button>Apply weights</button>
            </div>
          )}
        </form>
      ) : (
        <p>
          Stops per reel {value.strips.map((strip) => strip.length).join(" · ")}
        </p>
      )}
      <div className="studio-preview-actions">
        {weights ? (
          <button
            type="button"
            onClick={() =>
              edit("Restore Free Spins inheritance", (current) => {
                const next = { ...current };
                delete next.featureWeights;
                return next;
              })
            }
          >
            Restore inheritance
          </button>
        ) : (
          <button
            type="button"
            onClick={() =>
              edit("Override Free Spins source", (current) => ({
                ...current,
                featureWeights: cellWeightRows(current),
              }))
            }
          >
            Override with cell weights
          </button>
        )}
      </div>
    </>
  );
}
