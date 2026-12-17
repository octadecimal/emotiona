import { useState } from "react";
import {
  gridActions,
  maxGridActions,
  maxGridRepeats,
  maxGridWeight,
} from "../round-contract/grid-effects";
import type {
  GridEffectAction,
  GridEffectsConfig,
} from "../round-contract/grid-effects";
import { classicWinRules } from "../round-contract/win-rules";
import { activeCells, fullLayout, isActive } from "../round-contract/topology";
import { formatAmount } from "../round-player/frame";
import { FeatureTest } from "./feature-test";
import { StageInspector } from "./inspector-slot";
import { withoutGridEffects } from "./lines-draft";
import type { LinesDraft, LinesSymbol } from "./lines-draft";

const labels = {
  mystery: "Mystery replacement",
  expand: "Expand on reel",
  hold: "Hold sticky cells",
  collect: "Collect weighted coins",
  remove: "Remove symbols",
  refill: "Refill empty cells",
} satisfies Record<GridEffectAction["kind"], string>;

const views = ["Flow", "Rules", "Test"] as const;
type Edit = (label: string, change: (draft: LinesDraft) => unknown) => void;

export function enableGridEffects(draft: LinesDraft): LinesDraft {
  const layout = draft.winRules?.layout ?? fullLayout;
  const [column, row] = isActive(layout, [2, 1])
    ? [2, 1]
    : (activeCells(layout)[0] ?? [0, 0]);
  return {
    ...draft,
    ...(!draft.winRules && {
      winRules: classicWinRules,
      autoGridEffectsWinRules: true,
    }),
    gridEffects: {
      repeat: "respin",
      limit: 2,
      refill: draft.symbols
        .filter(({ enabled }) => enabled)
        .map(({ id }) => [id, 1]),
      actions: [
        {
          id: "hold-center",
          kind: "hold",
          select: { kind: "position", column, row },
        },
      ],
    },
  };
}

function RepeatRules({
  config,
  symbols,
  save,
}: {
  config: GridEffectsConfig;
  symbols: readonly LinesSymbol[];
  save: (config: unknown) => void;
}) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        save({
          ...config,
          repeat: fields.get("repeat"),
          limit: Number(fields.get("limit")),
          refill: symbols
            .map(({ id }) => [id, Number(fields.get(`weight-${id}`))] as const)
            .filter(([, weight]) => weight > 0),
        });
      }}
    >
      <div className="studio-feature-fields">
        <label>
          Repeat behavior
          <select name="repeat" defaultValue={config.repeat}>
            <option value="respin">Respin unheld cells</option>
            <option value="cascade">Remove wins and cascade</option>
          </select>
        </label>
        <label>
          Repeat limit
          <input
            name="limit"
            type="number"
            min={1}
            max={maxGridRepeats}
            defaultValue={config.limit}
            required
          />
        </label>
      </div>
      <p className="studio-feature-notice">
        Cascades stop when no unheld winning cells remain. A cascade that still
        needs a refill at the limit stays unclassified.
      </p>
      <h3>Replacement and refill weights</h3>
      <div className="studio-feature-weights">
        {symbols.map(({ id, name }) => (
          <label key={id}>
            {name} weight
            <input
              name={`weight-${id}`}
              type="number"
              min={0}
              max={maxGridWeight}
              defaultValue={
                config.refill.find(([symbol]) => symbol === id)?.[1] ?? 0
              }
              required
            />
          </label>
        ))}
      </div>
      <div className="studio-preview-actions">
        <button type="submit" className="studio-preview-primary">
          Apply repeat and weights
        </button>
      </div>
    </form>
  );
}

function ActionForm({
  action,
  symbols,
  save,
}: {
  action: GridEffectAction;
  symbols: readonly LinesSymbol[];
  save: (action: GridEffectAction) => void;
}) {
  const [kind, setKind] = useState(action.kind);
  const [select, setSelect] = useState(action.select.kind);
  const [coins, setCoins] = useState(
    () =>
      action.values ??
      ([
        ["1000000", 3],
        ["3000000", 1],
      ] as [string, number][]),
  );
  const initial = action.select;
  function updateCoin(
    index: number,
    update: (coin: [string, number]) => [string, number],
  ) {
    setCoins(
      coins.map((coin, position) => (position === index ? update(coin) : coin)),
    );
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const symbol = fields.get("symbol");
        const selection =
          select === "symbol"
            ? { kind: select, id: typeof symbol === "string" ? symbol : "" }
            : select === "position"
              ? {
                  kind: select,
                  column: Number(fields.get("column")) - 1,
                  row: Number(fields.get("row")) - 1,
                }
              : { kind: select };
        save({
          id: action.id,
          kind,
          select: selection,
          ...(kind === "collect" && { values: coins }),
        });
      }}
    >
      <div className="studio-feature-fields">
        <label>
          Action
          <select
            value={kind}
            onChange={(event) => {
              const next = gridActions.find(
                (item) => item === event.target.value,
              );
              if (!next) return;
              setKind(next);
              if (next === "refill" && select === "symbol") setSelect("all");
            }}
          >
            {gridActions.map((item) => (
              <option key={item} value={item}>
                {labels[item]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Select cells
          <select
            value={select}
            onChange={(event) => {
              const next = (
                ["all", "random", "position", "symbol"] as const
              ).find((item) => item === event.target.value);
              if (next) setSelect(next);
            }}
          >
            <option value="all">All eligible cells</option>
            <option value="random">One random eligible cell</option>
            <option value="position">Specific cell</option>
            {kind !== "refill" && (
              <option value="symbol">Matching symbol</option>
            )}
          </select>
        </label>
        {select === "symbol" && (
          <label>
            Matching symbol
            <select
              name="symbol"
              defaultValue={initial.kind === "symbol" ? initial.id : undefined}
            >
              {symbols.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        {select === "position" && (
          <>
            <label>
              Column
              <input
                name="column"
                type="number"
                min={1}
                max={5}
                defaultValue={
                  initial.kind === "position" ? initial.column + 1 : 1
                }
                required
              />
            </label>
            <label>
              Row
              <input
                name="row"
                type="number"
                min={1}
                max={3}
                defaultValue={initial.kind === "position" ? initial.row + 1 : 1}
                required
              />
            </label>
          </>
        )}
      </div>
      {kind === "collect" && (
        <>
          <p className="studio-feature-notice">
            Each selected coin is removed and credits one weighted value. Enter
            values in millionths of the paid wager (1,000,000 = 1×).
          </p>
          {coins.map(([value, weight], index) => (
            <div className="studio-feature-fields" key={index}>
              <label>
                Coin {index + 1} value
                <input
                  type="number"
                  value={value}
                  min={1}
                  max={1_000_000_000_000}
                  required
                  onChange={(event) =>
                    updateCoin(index, ([, weight]) => [
                      event.target.value,
                      weight,
                    ])
                  }
                />
              </label>
              <label>
                Coin {index + 1} weight
                <input
                  type="number"
                  value={weight || ""}
                  min={1}
                  max={maxGridWeight}
                  required
                  onChange={(event) =>
                    updateCoin(index, ([value]) => [
                      value,
                      Number(event.target.value),
                    ])
                  }
                />
              </label>
            </div>
          ))}
          <div className="studio-preview-actions">
            <button
              type="button"
              className="studio-preview-outline"
              disabled={coins.length >= 8}
              onClick={() => setCoins([...coins, ["", 1]])}
            >
              Add coin value
            </button>
            <button
              type="button"
              className="studio-preview-outline"
              disabled={coins.length <= 1}
              onClick={() => setCoins(coins.slice(0, -1))}
            >
              Remove last coin value
            </button>
          </div>
        </>
      )}
      <div className="studio-preview-actions">
        <button type="submit" className="studio-preview-soft">
          Apply action
        </button>
      </div>
    </form>
  );
}

export function GridEffectsEditor({
  value,
  config,
  edit,
  revisionId,
}: {
  value: LinesDraft;
  config: GridEffectsConfig;
  edit: Edit;
  revisionId: number;
}) {
  const [view, setView] = useState<(typeof views)[number]>("Flow");
  const symbols = value.symbols.filter(({ enabled }) => enabled);
  function change(label: string, next: GridEffectsConfig) {
    edit(label, (current) => ({ ...current, gridEffects: next }));
  }
  function move(index: number, offset: number) {
    const actions = config.actions.slice();
    const previous = actions[index];
    const next = actions[index + offset];
    if (!previous || !next) return;
    actions[index + offset] = previous;
    actions[index] = next;
    change("Reorder grid actions", { ...config, actions });
  }
  return (
    <>
      <StageInspector title="Inspector">
        <div className="studio-feature-inspector">
          <h2>Grid Effects</h2>
          <p>
            Actions run in order before Win Rules, including after each refill
            or respin.
          </p>
          <div className="studio-preview-line">
            <div className="studio-feature-row">
              <span>Repeat behavior</span>
              <b>{config.repeat === "cascade" ? "Cascade" : "Respin"}</b>
            </div>
            <div className="studio-feature-row">
              <span>Repeat limit</span>
              <b>{config.limit}</b>
            </div>
            <div className="studio-feature-row">
              <span>Ordered actions</span>
              <b>{config.actions.length}</b>
            </div>
          </div>
          {view !== "Rules" && (
            <button
              type="button"
              className="studio-preview-outline studio-preview-full"
              onClick={() => setView("Rules")}
            >
              Edit grid rules
            </button>
          )}
          {view !== "Test" && (
            <button
              type="button"
              className="studio-preview-primary studio-preview-full"
              onClick={() => setView("Test")}
            >
              Test round →
            </button>
          )}
        </div>
      </StageInspector>

      <div className="studio-feature-head">
        <h2>Grid Effects</h2>
        <div
          className="studio-feature-switch"
          role="group"
          aria-label="Feature views"
        >
          {views.map((name) => (
            <button
              type="button"
              key={name}
              className={view === name ? "studio-preview-soft" : undefined}
              aria-pressed={view === name}
              onClick={() => setView(name)}
            >
              {name}
            </button>
          ))}
        </div>
      </div>
      {view === "Flow" && (
        <>
          <ol className="studio-grid-effect-flow" aria-label="Grid effect flow">
            <li>Reveal starting grid</li>
            {config.actions.map((action) => (
              <li key={action.id}>
                {labels[action.kind]}
                {action.values &&
                  ` (${action.values.map(([amount]) => formatAmount(BigInt(amount))).join(", ")})`}
              </li>
            ))}
            <li>Evaluate and credit Win Rules</li>
            <li>
              {config.repeat === "cascade"
                ? "Remove accepted wins, drop and refill"
                : "Respin unheld cells"}{" "}
              · up to {config.limit}
            </li>
            <li>Settle round</li>
          </ol>
          <div className="studio-preview-actions">
            <button
              type="button"
              className="studio-preview-primary"
              onClick={() => setView("Rules")}
            >
              Edit grid rules
            </button>
          </div>
        </>
      )}
      {view === "Rules" && (
        <>
          <RepeatRules
            key={JSON.stringify([config.repeat, config.limit, config.refill])}
            config={config}
            symbols={symbols}
            save={(next) =>
              edit("Edit grid repeat and weights", (current) => ({
                ...current,
                gridEffects: next,
              }))
            }
          />
          <h3>Ordered grid actions</h3>
          <p className="studio-feature-notice">
            Actions run in order before Win Rules, including after each refill
            or respin. Sticky cells stay fixed for this round.
          </p>
          <ol className="studio-grid-effect-actions">
            {config.actions.map((action, index) => (
              <li key={action.id}>
                <fieldset>
                  <legend>
                    {index + 1}. {labels[action.kind]}
                  </legend>
                  <ActionForm
                    key={JSON.stringify(action)}
                    action={action}
                    symbols={symbols}
                    save={(next) =>
                      change("Edit grid action", {
                        ...config,
                        actions: config.actions.map((item) =>
                          item.id === action.id ? next : item,
                        ),
                      })
                    }
                  />
                  <div className="studio-preview-actions">
                    <button
                      type="button"
                      className="studio-preview-outline"
                      disabled={index === 0}
                      aria-label={`Move action ${index + 1} up`}
                      onClick={() => move(index, -1)}
                    >
                      Move up
                    </button>
                    <button
                      type="button"
                      className="studio-preview-outline"
                      disabled={index === config.actions.length - 1}
                      aria-label={`Move action ${index + 1} down`}
                      onClick={() => move(index, 1)}
                    >
                      Move down
                    </button>
                    <button
                      type="button"
                      className="studio-preview-outline"
                      aria-label={`Remove action ${index + 1}`}
                      onClick={() =>
                        change("Remove grid action", {
                          ...config,
                          actions: config.actions.filter(
                            (item) => item.id !== action.id,
                          ),
                        })
                      }
                    >
                      Remove action
                    </button>
                  </div>
                </fieldset>
              </li>
            ))}
          </ol>
          <div className="studio-preview-actions">
            <button
              type="button"
              className="studio-preview-soft"
              disabled={config.actions.length >= maxGridActions}
              onClick={() =>
                change("Add grid action", {
                  ...config,
                  actions: [
                    ...config.actions,
                    {
                      id: `action-${crypto.randomUUID()}`,
                      kind: "mystery",
                      select: { kind: "random" },
                    },
                  ],
                })
              }
            >
              Add action
            </button>
          </div>
        </>
      )}
      {view === "Test" && <FeatureTest key={revisionId} value={value} />}
      <div className="studio-preview-actions studio-preview-line">
        <button
          type="button"
          className="studio-preview-outline"
          onClick={() => edit("Disable Grid Effects", withoutGridEffects)}
        >
          Disable Grid Effects
        </button>
      </div>
    </>
  );
}
