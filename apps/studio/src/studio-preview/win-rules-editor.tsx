import { useState } from "react";
import { awardUnits } from "../round-contract/resolution-exact";
import {
  betweenModes,
  classicRuleKinds,
  classicWinRules,
  choice,
  directions,
  multiplierScopes,
  ruleKinds,
  stackingModes,
  withinModes,
} from "../round-contract/win-rules";
import type { WinRules } from "../round-contract/win-rules";
import { formatAmount } from "../round-player/frame";
import { signal, useStudioValue } from "./draft";
import type { StudioDraft } from "./draft";
import type { LinesDraft, LinesSymbol } from "./lines-draft";
import { editModeSection, linesMode, modeEditLabel } from "./mode-overrides";
import type { ResolvedModeDraft } from "./mode-overrides";
import {
  activeCells,
  adjacencies,
  fullLayout,
  topologyKinds,
} from "../round-contract/topology";
import type { Layout } from "../round-contract/topology";
import {
  CandidateBudget,
  LayoutFields,
  PatternFields,
} from "./topology-editor";

type Rule = WinRules["rules"][number];

export const winRuleLabels: Record<string, string> = {
  sum: "Sum",
  highest: "Highest",
  priority: "First paying rule by priority",
  "additive-bonus": "Add bonuses above 1×",
  product: "Multiply",
  line: "Line",
  scatter: "Scatter · at least the award count",
  count: "Count · exactly the award count",
  ways: "Consecutive reel ways",
  pattern: "Custom patterns",
  cluster: "Connected clusters",
  orthogonal: "Edges only",
  diagonal: "Edges and corners",
  "left-to-right": "Left to right",
  "right-to-left": "Right to left",
  both: "Both directions",
  "highest-per-path": "Highest per path or symbol",
  match: "Used in the win",
  substitution: "Used as a substitute",
  grid: "Anywhere on the grid",
};

const labels = winRuleLabels;

function newRule(id: string, kind: Rule["kind"], symbol = ""): Rule {
  return {
    id,
    kind,
    direction: "left-to-right",
    minimum: kind === "line" ? 1 : 3,
    priority: 0,
    exclusive: false,
    overlap: true,
    within: "highest-per-path",
    symbols: kind === "line" || !symbol ? [] : [symbol],
    awards: kind === "line" ? [] : [{ count: 3, amount: "5" }],
    ...(kind === "cluster" && { adjacency: "orthogonal" as const }),
    ...(kind === "pattern" && { patterns: [[]] }),
  };
}

const buffers = new WeakMap<
  StudioDraft<LinesDraft>,
  ReturnType<typeof signal<WinRules | undefined>>
>();

export function winRulesBuffer(draft: StudioDraft<LinesDraft>) {
  const buffer = buffers.get(draft) ?? signal<WinRules | undefined>(undefined);
  buffers.set(draft, buffer);
  return buffer;
}

export function editableWinRules(
  committed: WinRules | undefined,
  pending: WinRules | undefined,
): WinRules {
  if (pending) return pending;
  if (!committed) return classicWinRules;
  return {
    ...committed,
    rules: committed.rules.map((rule) => ({
      ...rule,
      awards: rule.awards.map((award) => ({
        ...award,
        amount: formatAmount(BigInt(award.amount)).slice(0, -1),
      })),
    })),
  };
}

export function commitWinRules(
  draft: StudioDraft<LinesDraft>,
  label: string,
  settings: WinRules,
  modeId: string = linesMode.id,
) {
  const winRules = {
    ...settings,
    rules: settings.rules.map((rule) => ({
      ...rule,
      awards: rule.awards.map((award) => ({
        ...award,
        amount: awardUnits([award.amount], "exact"),
      })),
    })),
  };
  draft.edit(
    modeEditLabel(draft.revision.get().value, modeId, label),
    (current) =>
      editModeSection(current, modeId, "winRules", (modeDraft) => {
        const next = { ...modeDraft, winRules };
        if (modeId === linesMode.id) {
          delete next.autoFreeSpinsWinRules;
          delete next.autoGridEffectsWinRules;
        }
        return next;
      }),
  );
}

function Mode<const T extends string>({
  label,
  options,
  value,
  change,
}: {
  label: string;
  options: readonly T[];
  value: T;
  change: (value: T) => void;
}) {
  return (
    <label>
      {label}
      <select
        value={value}
        onChange={(event) => change(choice(event.currentTarget.value, options))}
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {labels[option]}
          </option>
        ))}
      </select>
    </label>
  );
}

function Whole({
  label,
  value,
  min,
  max,
  change,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  change: (value: number) => void;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        value={Number.isFinite(value) ? value : ""}
        min={min}
        max={max}
        onChange={(event) => change(event.currentTarget.valueAsNumber)}
      />
    </label>
  );
}

function Toggle({
  label,
  checked,
  change,
}: {
  label: string;
  checked: boolean;
  change: (value: boolean) => void;
}) {
  return (
    <label>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => change(event.currentTarget.checked)}
      />{" "}
      {label}
    </label>
  );
}

function Symbols({
  label,
  symbols,
  selected,
  change,
}: {
  label: string;
  symbols: readonly LinesSymbol[];
  selected: readonly string[];
  change: (next: string[]) => void;
}) {
  return (
    <fieldset className="studio-win-symbols">
      <legend>{label}</legend>
      {symbols.map(({ id, name }) => (
        <Toggle
          key={id}
          label={name}
          checked={selected.includes(id)}
          change={(enabled) =>
            change(
              enabled
                ? [...selected, id]
                : selected.filter((symbol) => symbol !== id),
            )
          }
        />
      ))}
    </fieldset>
  );
}

function RuleFields({
  rule,
  symbols,
  layout,
  change,
}: {
  rule: Rule;
  symbols: readonly LinesSymbol[];
  layout: Layout | undefined;
  change: (patch: Partial<Rule> | ((current: Rule) => Rule)) => void;
}) {
  const line = rule.kind === "line";
  const ways = rule.kind === "ways";
  const maxCount = line || ways ? 5 : layout ? activeCells(layout).length : 15;
  return (
    <>
      <div className="studio-win-fields">
        <Mode
          label="Match type"
          options={layout ? ruleKinds : classicRuleKinds}
          value={rule.kind}
          change={(kind) =>
            change(() => ({
              ...newRule(rule.id, kind, symbols[0]?.id),
              priority: rule.priority,
            }))
          }
        />
        {(line || ways) && (
          <Mode
            label="Direction"
            options={directions}
            value={rule.direction}
            change={(direction) => change({ direction })}
          />
        )}
        {rule.kind === "cluster" && rule.adjacency && (
          <Mode
            label="Cluster adjacency"
            options={adjacencies}
            value={rule.adjacency}
            change={(adjacency) => change({ adjacency })}
          />
        )}
        <Whole
          label="Minimum matches"
          min={1}
          max={maxCount}
          value={rule.minimum}
          change={(minimum) => change({ minimum })}
        />
        <Whole
          label="Priority"
          min={0}
          max={65535}
          value={rule.priority}
          change={(priority) => change({ priority })}
        />
        <Mode
          label="Within this rule"
          options={withinModes}
          value={rule.within}
          change={(within) => change({ within })}
        />
      </div>
      {ways && (
        <p>
          Check each distinct combination on consecutive reels from the selected
          edge, at the longest qualifying award count.
          {!rule.overlap &&
            " Ways that reuse a paying cell are rejected. Allow shared positions to let those ways pay together."}
        </p>
      )}
      {rule.kind === "cluster" && (
        <p>
          Pay each connected group at its exact size. Inactive cells break
          connections.
        </p>
      )}
      <div className="studio-win-options">
        <Toggle
          label="Allow shared positions"
          checked={rule.overlap}
          change={(overlap) => change({ overlap })}
        />
        <Toggle
          label="Exclusive across rules"
          checked={rule.exclusive}
          change={(exclusive) => change({ exclusive })}
        />
      </div>
      {rule.kind === "pattern" && layout && rule.patterns && (
        <PatternFields
          layout={layout}
          patterns={rule.patterns}
          change={(patterns) => change({ patterns })}
        />
      )}
      {rule.within === "sum" && (
        <p>
          {line
            ? "Sum adds distinct prefixes and wild substitutes. Allow shared positions to pay wins that use the same cells."
            : ways
              ? "Sum adds every qualifying way, including distinct wild substitutions."
              : rule.kind === "scatter"
                ? "Allow shared positions to add every qualifying scatter threshold."
                : "Sum adds the awards for all qualifying exact counts."}
        </p>
      )}
      <Symbols
        label={
          line ? "Qualifying symbols (empty means all)" : "Qualifying symbols"
        }
        symbols={symbols}
        selected={rule.symbols}
        change={(value) => change({ symbols: value })}
      />
      {!line && (
        <fieldset className="studio-win-awards">
          <legend>Grid awards</legend>
          {rule.awards.map((award, index) => {
            const update = (patch: Partial<typeof award>) =>
              change({
                awards: rule.awards.map((entry, offset) =>
                  offset === index ? { ...entry, ...patch } : entry,
                ),
              });
            return (
              <div className="studio-win-fields" key={index}>
                <Whole
                  label="Award count"
                  value={award.count}
                  min={rule.minimum}
                  max={maxCount}
                  change={(count) => update({ count })}
                />
                <label>
                  Award (×)
                  <input
                    inputMode="decimal"
                    value={award.amount}
                    onChange={(event) =>
                      update({ amount: event.currentTarget.value })
                    }
                  />
                </label>
                <button
                  type="button"
                  onClick={() =>
                    change({
                      awards: rule.awards.filter(
                        (_, offset) => offset !== index,
                      ),
                    })
                  }
                >
                  Remove award
                </button>
              </div>
            );
          })}
          <button
            type="button"
            disabled={rule.awards.length >= maxCount}
            onClick={() => {
              const count = Array.from(
                { length: maxCount },
                (_, index) => index + 1,
              ).find(
                (count) =>
                  count >= rule.minimum &&
                  !rule.awards.some((award) => award.count === count),
              );
              if (count !== undefined)
                change({ awards: [...rule.awards, { count, amount: "5" }] });
            }}
          >
            Add grid award
          </button>
        </fieldset>
      )}
    </>
  );
}

function SymbolEffects({
  symbols,
  settings,
  change,
}: {
  symbols: readonly LinesSymbol[];
  settings: WinRules;
  change: (next: WinRules) => void;
}) {
  const [selected, setSelected] = useState("");
  const symbolId = symbols.some(({ id }) => id === selected)
    ? selected
    : symbols[0]?.id;
  if (!symbolId) return null;
  const wild = settings.wilds.find((entry) => entry.symbolId === symbolId);
  const bonus = settings.multipliers.find(
    (entry) => entry.symbolId === symbolId,
  );
  const otherWilds = settings.wilds.filter(
    (entry) => entry.symbolId !== symbolId,
  );
  const otherBonuses = settings.multipliers.filter(
    (entry) => entry.symbolId !== symbolId,
  );
  return (
    <fieldset>
      <legend>Symbol behavior</legend>
      <label>
        Symbol
        <select
          value={symbolId}
          onChange={(event) => setSelected(event.currentTarget.value)}
        >
          {symbols.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <div className="studio-win-options">
        <Toggle
          label="Wild substitute"
          checked={wild !== undefined}
          change={(enabled) =>
            change({
              ...settings,
              wilds: enabled
                ? [...otherWilds, { symbolId, ownPay: false, excludes: [] }]
                : otherWilds,
            })
          }
        />
        <Toggle
          label="Award multiplier"
          checked={bonus !== undefined}
          change={(enabled) =>
            change({
              ...settings,
              multipliers: enabled
                ? [...otherBonuses, { symbolId, factor: 2, scope: "match" }]
                : otherBonuses,
            })
          }
        />
      </div>
      {wild && (
        <>
          <Toggle
            label="Pays as itself"
            checked={wild.ownPay}
            change={(ownPay) =>
              change({
                ...settings,
                wilds: [...otherWilds, { ...wild, ownPay }],
              })
            }
          />
          <Symbols
            label="Cannot substitute for"
            symbols={symbols.filter(({ id }) => id !== symbolId)}
            selected={wild.excludes}
            change={(excludes) =>
              change({
                ...settings,
                wilds: [...otherWilds, { ...wild, excludes }],
              })
            }
          />
        </>
      )}
      {bonus && (
        <div className="studio-win-fields">
          <Whole
            label="Multiplier (×)"
            value={bonus.factor}
            min={2}
            max={16}
            change={(factor) =>
              change({
                ...settings,
                multipliers: [...otherBonuses, { ...bonus, factor }],
              })
            }
          />
          <Mode
            label="Multiplier scope"
            options={multiplierScopes}
            value={bonus.scope}
            change={(scope) =>
              change({
                ...settings,
                multipliers: [...otherBonuses, { ...bonus, scope }],
              })
            }
          />
        </div>
      )}
    </fieldset>
  );
}

export function WinRulesEditor({
  draft,
  value,
  resolved,
}: {
  draft: StudioDraft<LinesDraft>;
  value: LinesDraft;
  resolved?: ResolvedModeDraft;
}) {
  const modeId = resolved?.modeId ?? linesMode.id;
  const isChild = resolved?.isChild ?? false;
  const readOnly = isChild && Boolean(resolved?.inherited.winRules);
  const buffer = winRulesBuffer(draft);
  const pending = useStudioValue(buffer);
  const committed = value.winRules;
  const settings = editableWinRules(committed, readOnly ? undefined : pending);
  const [error, setError] = useState("");
  const symbols = value.symbols.filter(({ enabled }) => enabled);

  function change(next: WinRules) {
    if (readOnly) return;
    buffer.set(next);
    draft.setPending(true, "game", () => buffer.set(undefined));
    setError("");
  }

  function reset() {
    buffer.set(undefined);
    if (pending) draft.setPending(false);
    setError("");
  }

  function apply() {
    if (readOnly) return;
    try {
      commitWinRules(draft, "Apply win rules", settings, modeId);
      reset();
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Check the rule settings.",
      );
    }
  }

  return (
    <details className="studio-win-editor">
      <summary>Configure win rules</summary>
      <fieldset disabled={readOnly} className="studio-win-fieldset">
        {isChild ? (
          <p className="studio-symbol-note">
            {readOnly
              ? `Inherited from Base game. Override ${resolved?.modeLabel ?? modeId} win rules to edit.`
              : "Grid layout is shared across all modes. Switch to Base game to edit the layout."}
          </p>
        ) : settings.layout ? (
          <>
            <LayoutFields
              layout={settings.layout}
              change={(layout) => change({ ...settings, layout })}
            />
            <button
              type="button"
              disabled={settings.rules.some(({ kind }) =>
                topologyKinds.some((topology) => topology === kind),
              )}
              onClick={() => {
                const classic = { ...settings };
                delete classic.layout;
                change(classic);
              }}
            >
              Use classic 5×3 layout
            </button>
            <CandidateBudget value={value} settings={settings} />
          </>
        ) : (
          <button
            type="button"
            disabled={value.freeSpins !== undefined}
            onClick={() => change({ ...settings, layout: fullLayout })}
          >
            Enable custom layout
          </button>
        )}
        {!isChild && value.freeSpins && (
          <p>
            Free Spins use structured Win Rules with the classic 5×3 layout.
          </p>
        )}
        <div className="studio-win-fields">
          <Mode
            label="Between rules"
            options={betweenModes}
            value={settings.between}
            change={(between) => change({ ...settings, between })}
          />
          <Mode
            label="Stack multipliers"
            options={stackingModes}
            value={settings.stack}
            change={(stack) => change({ ...settings, stack })}
          />
        </div>
        <SymbolEffects symbols={symbols} settings={settings} change={change} />
        {settings.rules.map((rule) => (
          <details key={rule.id} className="studio-win-rule">
            <summary>
              {rule.id} · {labels[rule.kind]}
            </summary>
            <RuleFields
              rule={rule}
              symbols={symbols}
              layout={settings.layout}
              change={(patch) =>
                change({
                  ...settings,
                  rules: settings.rules.map((entry) =>
                    entry.id === rule.id
                      ? typeof patch === "function"
                        ? patch(entry)
                        : { ...entry, ...patch }
                      : entry,
                  ),
                })
              }
            />
            <button
              type="button"
              disabled={settings.rules.length <= 1}
              onClick={() =>
                change({
                  ...settings,
                  rules: settings.rules.filter(({ id }) => id !== rule.id),
                })
              }
            >
              Remove rule
            </button>
          </details>
        ))}
        <div className="studio-preview-actions">
          <button
            type="button"
            disabled={settings.rules.length >= 8}
            onClick={() => {
              const id = Array.from(
                { length: 8 },
                (_, index) => "rule-" + (index + 1),
              ).find((id) => !settings.rules.some((rule) => rule.id === id));
              if (id)
                change({
                  ...settings,
                  rules: [
                    ...settings.rules,
                    newRule(id, "scatter", symbols[0]?.id),
                  ],
                });
            }}
          >
            Add rule
          </button>
          <button
            type="button"
            disabled={!pending && committed !== undefined}
            onClick={apply}
          >
            Apply win rules
          </button>
          {pending && (
            <button type="button" onClick={reset}>
              Discard rule edits
            </button>
          )}
          {!isChild && committed && !value.freeSpins && !value.gridEffects && (
            <button
              type="button"
              onClick={() => {
                draft.edit("Restore classic line wins", (current) => ({
                  ...current,
                  winRules: undefined,
                }));
                reset();
              }}
            >
              Restore classic line wins
            </button>
          )}
        </div>
        {error && (
          <p role="alert" className="studio-path-warning">
            {error}
          </p>
        )}
      </fieldset>
    </details>
  );
}
