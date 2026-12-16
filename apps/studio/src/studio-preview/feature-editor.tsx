import { useEffect, useState } from "react";
import { freeSpinsFields } from "../round-contract/free-spins";
import type { FreeSpinsConfig } from "../round-contract/free-spins";
import { maxCellWeight } from "../round-contract/independent";
import { resolveLines } from "../round-contract/resolution";
import { classicWinRules } from "../round-contract/win-rules";
import { useStudioValue } from "./draft";
import type { StudioDraft } from "./draft";
import { FeatureTest } from "./feature-test";
import { enableGridEffects, GridEffectsEditor } from "./grid-effects-editor";
import { linesAuthoringJson, withoutFreeSpins } from "./lines-draft";
import type { LinesDraft, LinesSymbol } from "./lines-draft";
import { cellWeightRows } from "./reel-source";
import "./features.css";

const views = ["Flow", "Rules", "Test"] as const;
type Field = keyof typeof freeSpinsFields | "symbolId";
type Edit = (label: string, change: (current: LinesDraft) => unknown) => void;
type Definition = { config: FreeSpinsConfig; symbols: readonly LinesSymbol[] };

const ruleOrder = [
  {
    id: "entry",
    name: "After paid spin",
    conditions:
      "Count the trigger symbol anywhere on the paid grid after crediting wins.",
    conditionFields: ["symbolId", "entryThreshold"],
    actions: "Enter Free Spins and initialize the feature counters.",
    actionFields: ["initialSpins", "initialMultiplier"],
  },
  {
    id: "start",
    name: "Start free spin",
    conditions: "A spin remains.",
    conditionFields: [],
    actions:
      "Consume one spin, draw and evaluate the grid, and copy the next multiplier into spin state.",
    actionFields: [],
  },
  {
    id: "credit",
    name: "After free-spin evaluation",
    conditions: "The grid has been evaluated with Win Rules.",
    conditionFields: [],
    actions:
      "Credit accepted wins at the current multiplier. Then increase the next multiplier.",
    actionFields: ["multiplierIncrement"],
  },
  {
    id: "retrigger",
    name: "After multiplier advances",
    conditions: "Count the same trigger symbol anywhere on the free-spin grid.",
    conditionFields: ["retriggerThreshold"],
    actions: "Add extra spins to the remaining counter.",
    actionFields: ["retriggerSpins"],
  },
  {
    id: "exit",
    name: "After retrigger check",
    conditions: "No spins remain.",
    conditionFields: [],
    actions: "Leave Free Spins and settle the complete paid round.",
    actionFields: [],
  },
] as const satisfies readonly {
  id: string;
  name: string;
  conditions: string;
  conditionFields: readonly Field[];
  actions: string;
  actionFields: readonly Field[];
}[];

type Rule = (typeof ruleOrder)[number];
type NodeId = Rule["id"] | "base" | "feature" | "settled";

function RuleFields({
  config,
  symbols,
  fields,
}: Definition & { fields: readonly Field[] }) {
  return fields.map((key) => {
    if (key === "symbolId")
      return (
        <label key={key}>
          Trigger symbol
          <select name={key} defaultValue={config.symbolId}>
            {symbols.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      );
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
  });
}

function RuleProperties({ rule, ...definition }: Definition & { rule: Rule }) {
  return (
    <div className="studio-feature-rule-properties">
      <section>
        <h4>Conditions</h4>
        <p>{rule.conditions}</p>
        <RuleFields fields={rule.conditionFields} {...definition} />
      </section>
      <section>
        <h4>Actions</h4>
        <p>{rule.actions}</p>
        <RuleFields fields={rule.actionFields} {...definition} />
      </section>
    </div>
  );
}

function RulesForm({
  rules,
  config,
  symbols,
  edit,
  all,
}: Definition & {
  rules: readonly Rule[];
  edit: Edit;
  all?: boolean;
}) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const settings = Object.fromEntries(
          [...form].map(([key, value]) => [
            key,
            key === "symbolId" ? value : Number(value),
          ]),
        );
        edit("Edit Free Spins rules", (current) => ({
          ...current,
          freeSpins: { ...config, ...settings },
        }));
      }}
    >
      {all ? (
        <ol className="studio-feature-rules" aria-label="Ordered feature rules">
          {rules.map((rule) => (
            <li key={rule.id}>
              <h3>{rule.name}</h3>
              <RuleProperties rule={rule} config={config} symbols={symbols} />
            </li>
          ))}
        </ol>
      ) : (
        rules.map((rule) => (
          <RuleProperties
            key={rule.id}
            rule={rule}
            config={config}
            symbols={symbols}
          />
        ))
      )}
      {rules.some(
        ({ conditionFields, actionFields }) =>
          conditionFields.length + actionFields.length > 0,
      ) && (
        <div className="studio-preview-actions">
          <button>{all ? "Apply feature rules" : "Apply rule"}</button>
        </div>
      )}
    </form>
  );
}

function ScopedState({ config }: { config: FreeSpinsConfig }) {
  return (
    <details className="studio-feature-state">
      <summary>Scoped state</summary>
      <dl>
        <dt>Round · credited total (payout units)</dt>
        <dd>Starts at 0 for each paid round.</dd>
        <dt>Feature · spins-remaining (counter)</dt>
        <dd>Starts at {config.initialSpins} on entry.</dd>
        <dt>Feature · next-multiplier (counter)</dt>
        <dd>Starts at {config.initialMultiplier} on entry.</dd>
        <dt>Spin · current-multiplier (counter)</dt>
        <dd>Copies next-multiplier on each free spin.</dd>
      </dl>
    </details>
  );
}

function FeatureFlow({
  value,
  config,
  symbols,
  selected,
  select,
  edit,
}: Definition & {
  value: LinesDraft;
  selected: NodeId;
  select: (id: NodeId) => void;
  edit: Edit;
}) {
  const symbol =
    symbols.find(({ id }) => id === config.symbolId)?.name ?? config.symbolId;
  const nodes = {
    base: ["Base game", "One paid spin"],
    entry: [
      "Entry trigger",
      `${config.entryThreshold}+ ${symbol} → ${config.initialSpins} spins`,
    ],
    feature: [
      "Free Spins",
      value.featureWeights
        ? "Feature cell weights"
        : "Inherits Base game source",
    ],
    start: ["Consume a spin", "Draw and evaluate"],
    credit: [
      "Credit and advance",
      `+${config.multiplierIncrement}× for the next spin`,
    ],
    retrigger: [
      "Retrigger",
      `${config.retriggerThreshold}+ ${symbol} → +${config.retriggerSpins} spins`,
    ],
    exit: ["Exit check", "No spins remain"],
    settled: ["Round ends", "Settle the paid round"],
  } as const;
  const rule = ruleOrder.find(({ id }) => id === selected);

  return (
    <div className="studio-feature-work">
      <div
        className="studio-feature-flow"
        role="group"
        aria-label="Feature flow"
      >
        {(Object.keys(nodes) as NodeId[]).map((id) => (
          <div key={id} data-node={id}>
            <button
              type="button"
              aria-pressed={selected === id}
              onClick={() => select(id)}
            >
              <strong>{nodes[id][0]}</strong>
              <span>{nodes[id][1]}</span>
            </button>
          </div>
        ))}
        <p className="studio-feature-bypass">
          Below entry threshold → round ends
        </p>
        <p className="studio-feature-loop">
          Spins remain → return to Free Spins
        </p>
      </div>
      <section
        className="studio-feature-properties"
        aria-label="Feature properties"
      >
        <h3>{nodes[selected][0]}</h3>
        {rule ? (
          <RulesForm
            key={selected}
            rules={[rule]}
            config={config}
            symbols={symbols}
            edit={edit}
          />
        ) : selected === "feature" ? (
          <FeatureDistribution value={value} edit={edit} />
        ) : (
          <p>{nodes[selected][1]}.</p>
        )}
      </section>
    </div>
  );
}

export function FeatureEditor({ draft }: { draft: StudioDraft<LinesDraft> }) {
  const { id, value } = useStudioValue(draft.revision);
  const [view, setView] = useState<(typeof views)[number]>("Flow");
  const [selected, setSelected] = useState<NodeId>("entry");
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
          : "Could not update feature rules.",
      );
    }
  }

  if (value.gridEffects) {
    return (
      <section className="studio-preview-card studio-features">
        <GridEffectsEditor
          value={value}
          config={value.gridEffects}
          edit={edit}
          revisionId={id}
        />
        {error && <p role="alert">{error}</p>}
        <MathIdentity key={id} value={value} />
      </section>
    );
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
            : "Add Free Spins to the paid round."}
        </p>
        <div className="studio-preview-actions">
          <button
            type="button"
            disabled={!symbol || topology}
            onClick={() => {
              if (!symbol) return;
              setView("Flow");
              setSelected("entry");
              edit("Enable Free Spins", (current) => ({
                ...current,
                ...(!current.winRules && {
                  winRules: classicWinRules,
                  autoFreeSpinsWinRules: true,
                }),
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
          <button
            type="button"
            disabled={!symbol}
            onClick={() => edit("Enable Grid Effects", enableGridEffects)}
          >
            Enable Grid Effects
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        <MathIdentity key={id} value={value} />
      </section>
    );
  }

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
      {view === "Flow" ? (
        <FeatureFlow
          key={`flow-${id}`}
          value={value}
          config={config}
          symbols={symbols}
          selected={selected}
          select={(node) => {
            setError("");
            setSelected(node);
          }}
          edit={edit}
        />
      ) : view === "Rules" ? (
        <RulesForm
          key={`rules-${id}`}
          rules={ruleOrder}
          config={config}
          symbols={symbols}
          edit={edit}
          all
        />
      ) : (
        <FeatureTest key={`test-${id}`} value={value} />
      )}
      {view !== "Test" && <ScopedState config={config} />}
      {error && <p role="alert">{error}</p>}
      <MathIdentity key={`math-${id}`} value={value} />
      <div className="studio-preview-actions">
        <button
          type="button"
          onClick={() => edit("Disable Free Spins", withoutFreeSpins)}
        >
          Disable Free Spins
        </button>
      </div>
    </section>
  );
}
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
