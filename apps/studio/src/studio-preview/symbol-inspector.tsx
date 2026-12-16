import { useState } from "react";
import type { FormEvent } from "react";
import { useStudioValue } from "./draft";
import {
  changeSymbolParticipation,
  clusteringRange,
  decodeSymbol,
  fitPolicies,
  symbolReferences,
  tiers,
  weightRange,
} from "./lines-draft";
import type { LinesDraft, LinesSymbol, SymbolSetting } from "./lines-draft";
import { paySelection } from "./paytable";
import { PaytableInspector } from "./paytable-inspector";
import type { EditorProps } from "./registry";
import { ReelInspector, useSelectedStop } from "./reel-inspector";
import { SymbolGlyph } from "./symbol-glyph";
import { useSelectedSymbol } from "./symbols-library";

type Draft = EditorProps<LinesDraft>["draft"];

function FitFields({
  name,
  label,
  setting,
  range,
}: {
  name: "weight" | "clustering";
  label: string;
  setting: SymbolSetting;
  range: typeof weightRange;
}) {
  const [policy, setPolicy] = useState<string>(setting.policy);
  return (
    <fieldset className="studio-symbol-fit">
      <legend>{label}</legend>
      <div className="studio-symbol-fit-inputs">
        <label>
          Value
          <input
            name={name}
            aria-label={label}
            type="number"
            required
            {...range}
            step={1}
            defaultValue={setting.value}
          />
        </label>
        <label>
          Fit permission
          <select
            name={`${name}Policy`}
            aria-label={`${label} fit permission`}
            value={policy}
            onChange={(event) => setPolicy(event.currentTarget.value)}
          >
            {fitPolicies.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        </label>
      </div>
      {policy === "Bounded" && (
        <div className="studio-symbol-fit-inputs">
          <label>
            Minimum
            <input
              name={`${name}Min`}
              aria-label={`${label} minimum`}
              type="number"
              required
              {...range}
              step={1}
              defaultValue={setting.min}
            />
          </label>
          <label>
            Maximum
            <input
              name={`${name}Max`}
              aria-label={`${label} maximum`}
              type="number"
              required
              {...range}
              step={1}
              defaultValue={setting.max}
            />
          </label>
        </div>
      )}
    </fieldset>
  );
}

function readSetting(form: FormData, name: string, previous: SymbolSetting) {
  const minimum = form.get(`${name}Min`);
  const maximum = form.get(`${name}Max`);
  return {
    value: Number(form.get(name)),
    policy: form.get(`${name}Policy`),
    min: minimum === null ? previous.min : Number(minimum),
    max: maximum === null ? previous.max : Number(maximum),
  };
}

function SymbolFields({
  draft,
  symbol,
  onReset,
}: {
  draft: Draft;
  symbol: LinesSymbol;
  onReset: () => void;
}) {
  const pending = useStudioValue(draft.pending);
  const [error, setError] = useState("");

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const groupText = form.get("groups");
    const groups =
      typeof groupText === "string"
        ? groupText
            .split(",")
            .map((name) => name.trim())
            .filter(Boolean)
        : [];
    const updated = {
      ...symbol,
      name: form.get("name"),
      icon: form.get("icon"),
      color: form.get("color"),
      tier: form.get("tier"),
      groups,
      weight: readSetting(form, "weight", symbol.weight),
      clustering: readSetting(form, "clustering", symbol.clustering),
    };
    try {
      const decoded = decodeSymbol(updated);
      if (JSON.stringify(decoded) === JSON.stringify(symbol)) {
        event.currentTarget.reset();
      } else {
        draft.edit(`Edit ${symbol.name}`, (value) => ({
          ...value,
          symbols: value.symbols.map((item) =>
            item.id === symbol.id ? decoded : item,
          ),
        }));
      }
      draft.setPending(false);
      setError("");
    } catch (error) {
      if (error instanceof Error) setError(error.message);
      else throw error;
    }
  }

  return (
    <form
      className="studio-symbol-form"
      onSubmit={apply}
      onChange={() => draft.setPending(true, "game")}
    >
      <label>
        Name
        <input name="name" maxLength={48} defaultValue={symbol.name} required />
      </label>
      <div className="studio-symbol-fit-inputs">
        <label>
          Icon or text
          <input
            name="icon"
            maxLength={12}
            defaultValue={symbol.icon}
            required
          />
        </label>
        <label>
          Color
          <input name="color" type="color" defaultValue={symbol.color} />
        </label>
      </div>
      <label>
        Tier
        <select name="tier" defaultValue={symbol.tier}>
          {tiers.map((tier) => (
            <option key={tier}>{tier}</option>
          ))}
        </select>
      </label>
      <label>
        Groups
        <input
          name="groups"
          defaultValue={symbol.groups.join(", ")}
          maxLength={542}
          aria-describedby="studio-symbol-group-hint"
        />
      </label>
      <small id="studio-symbol-group-hint">
        Separate group names with commas. Symbols can share groups.
      </small>
      <FitFields
        name="weight"
        label="Rarity weight"
        setting={symbol.weight}
        range={weightRange}
      />
      <FitFields
        name="clustering"
        label="Clustering (%)"
        setting={symbol.clustering}
        range={clusteringRange}
      />
      {error && <p role="alert">{error}</p>}
      <div className="studio-preview-actions">
        <button
          type="submit"
          className="studio-symbol-primary"
          disabled={!pending}
        >
          Apply changes
        </button>
        <button type="button" disabled={!pending} onClick={onReset}>
          Reset
        </button>
      </div>
    </form>
  );
}

function ReferenceImpact({
  value,
  symbol,
  draft,
}: {
  value: LinesDraft;
  symbol: LinesSymbol;
  draft: Draft;
}) {
  const { awards, stopCount } = symbolReferences(value, symbol.id);
  const hasReferences = stopCount > 0 || awards.length > 0;
  const pending = useStudioValue(draft.pending);
  const [action, setAction] = useState<"disable" | "delete" | null>(null);
  const [replacement, setReplacement] = useState("");
  const [error, setError] = useState("");
  const alternatives = value.symbols.filter(
    ({ id, enabled }) => enabled && id !== symbol.id,
  );
  const target = alternatives.find(({ id }) => id === replacement);
  const targetAwards = new Set(
    symbolReferences(value, replacement).awards.map(({ count }) => count),
  );
  const retained = awards
    .filter(({ count }) => targetAwards.has(count))
    .map(({ count }) => count);

  function change() {
    if (!action) return;
    try {
      draft.edit(
        `${action === "delete" ? "Delete" : "Disable"} ${symbol.name}`,
        (current) =>
          changeSymbolParticipation(current, symbol.id, action, replacement),
      );
    } catch (error) {
      if (error instanceof Error) setError(error.message);
      else throw error;
    }
  }

  return (
    <section className="studio-symbol-impact" aria-label="Reference impact">
      <h4>Reference impact</h4>
      <p>
        {stopCount}{" "}
        {value.source === "independent" ? "stored cyclic stops" : "reel stops"}{" "}
        · {awards.length} awards · {symbol.groups.length} groups
      </p>
      {action ? (
        <div className="studio-symbol-form">
          {hasReferences && (
            <>
              <label>
                Replacement symbol
                <select
                  value={replacement}
                  onChange={(event) => {
                    setReplacement(event.currentTarget.value);
                    setError("");
                  }}
                >
                  <option value="">Choose a symbol</option>
                  {alternatives.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              {target ? (
                <p>
                  Stops and unmatched awards move to {target.name}.
                  {retained.length > 0 &&
                    ` ${target.name} keeps its existing awards for ${retained.join(", ")} matches.`}
                </p>
              ) : (
                <p>
                  Choose an enabled replacement to avoid leaving orphaned
                  references.
                </p>
              )}
            </>
          )}
          {action === "delete" && (
            <p>Deleting {symbol.name} also removes its group memberships.</p>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="studio-preview-actions">
            <button
              type="button"
              disabled={pending || (hasReferences && !target)}
              onClick={change}
            >
              {hasReferences ? "Remap and " : ""}
              {action === "delete" ? "delete" : "disable"} {symbol.name}
            </button>
            <button
              type="button"
              onClick={() => {
                setAction(null);
                setError("");
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="studio-preview-actions">
          {symbol.enabled ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => setAction("disable")}
            >
              Disable
            </button>
          ) : (
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                draft.edit(`Enable ${symbol.name}`, (current) => ({
                  ...current,
                  symbols: current.symbols.map((item) =>
                    item.id === symbol.id ? { ...item, enabled: true } : item,
                  ),
                }))
              }
            >
              Enable
            </button>
          )}
          <button
            type="button"
            disabled={pending}
            onClick={() => setAction("delete")}
          >
            Delete symbol
          </button>
        </div>
      )}
    </section>
  );
}

function InspectorFields({
  draft,
  symbol,
  value,
}: {
  draft: Draft;
  symbol: LinesSymbol;
  value: LinesDraft;
}) {
  const [reset, setReset] = useState(0);
  return (
    <>
      <SymbolFields
        key={reset}
        draft={draft}
        symbol={symbol}
        onReset={() => {
          draft.setPending(false);
          setReset((current) => current + 1);
        }}
      />
      <ReferenceImpact value={value} symbol={symbol} draft={draft} />
    </>
  );
}

function SymbolDetails({ draft }: EditorProps<LinesDraft>) {
  const symbol = useSelectedSymbol(draft);
  const { id, value } = useStudioValue(draft.revision);
  if (!symbol) return <p>Select a symbol to inspect it.</p>;
  return (
    <>
      <h3 className="studio-symbol-heading">
        <SymbolGlyph symbol={symbol} /> {symbol.name}
      </h3>
      <p className="studio-symbol-note">
        {symbol.id} · {symbol.enabled ? "Enabled" : "Disabled"} · {symbol.tier}
      </p>
      <InspectorFields
        key={`${symbol.id}:${id}`}
        symbol={symbol}
        value={value}
        draft={draft}
      />
    </>
  );
}

export function SymbolInspector(props: EditorProps<LinesDraft>) {
  const { draft } = props;
  const award = paySelection(useStudioValue(draft.selection));
  const position = useSelectedStop(draft);
  if (award) return <PaytableInspector draft={draft} {...award} />;
  return position ? (
    <ReelInspector {...props} position={position} />
  ) : (
    <SymbolDetails {...props} />
  );
}
