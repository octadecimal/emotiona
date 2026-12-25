import type { ReactNode } from "react";
import { encodeEditor } from "../../games/revision-client";
import type { Revision } from "../../games/revision-client";
import type { LinesDraft } from "../../model/lines-draft";
import { ShellDownIcon, ShellRightIcon } from "../shell/icons";
import { groups, parts } from "./compare";
import type { Group } from "./compare";
import { formatTimestamp } from "./helpers";

export function RevisionCompare({
  comparison,
  current,
  choices,
  onChoices,
  disabled,
  onAdopt,
}: {
  comparison: { name: string; value: LinesDraft };
  current: LinesDraft;
  choices: readonly Group[];
  onChoices: (next: Group[]) => void;
  disabled: boolean;
  onAdopt: () => void;
}) {
  const currentParts = parts(current);
  const compared = parts(comparison.value);
  return (
    <fieldset className="studio-history-compare">
      <legend>Compare {comparison.name} with current draft</legend>
      {groups.map(({ label, key }) => {
        const changed =
          encodeEditor(currentParts[key]) !== encodeEditor(compared[key]) ||
          (key === "features" &&
            (currentParts.payouts.autoFreeSpinsWinRules !==
              compared.payouts.autoFreeSpinsWinRules ||
              currentParts.payouts.autoHoldSpinWinRules !==
                compared.payouts.autoHoldSpinWinRules ||
              currentParts.payouts.autoGridEffectsWinRules !==
                compared.payouts.autoGridEffectsWinRules));
        const name =
          key === "features" &&
          (currentParts.features.holdSpin ||
            compared.features.holdSpin ||
            currentParts.features.gridEffects ||
            compared.features.gridEffects ||
            currentParts.features.wagerModes?.length ||
            compared.features.wagerModes?.length)
            ? currentParts.features.freeSpins ||
              compared.features.freeSpins ||
              currentParts.features.holdSpin ||
              compared.features.holdSpin ||
              currentParts.features.wagerModes?.length ||
              compared.features.wagerModes?.length
              ? "Features"
              : "Grid Effects"
            : label;
        return (
          <label key={key}>
            <input
              type="checkbox"
              disabled={!changed}
              checked={changed && choices.includes(key)}
              onChange={(event) =>
                onChoices(
                  event.target.checked
                    ? [...choices, key]
                    : choices.filter((item) => item !== key),
                )
              }
            />
            {name} · {changed ? "Changed" : "Same"}
          </label>
        );
      })}
      {choices.includes("presentation") && (
        <p>Includes custom artwork and the visual theme.</p>
      )}
      {choices.includes("targets") && (
        <p>The adopted threshold uses this draft’s maximum return policy.</p>
      )}
      <button
        type="button"
        className="button button-secondary"
        disabled={disabled || !choices.length}
        onClick={onAdopt}
      >
        Adopt selected changes
      </button>
    </fieldset>
  );
}

export function RevisionList({
  revisions,
  open,
  onToggle,
  busy,
  forkDisabled,
  forkName,
  onForkName,
  comparison,
  onCompare,
  onFork,
}: {
  revisions: readonly Revision[];
  open: string;
  onToggle: (id: string) => void;
  busy: boolean;
  forkDisabled: boolean;
  forkName: string;
  onForkName: (name: string) => void;
  /** The open row's comparison. */
  comparison: ReactNode;
  onCompare: (id: string) => void;
  onFork: (revision: Revision, trigger: HTMLElement) => void;
}) {
  if (!revisions.length)
    return (
      <p className="ui-label">
        No revisions yet. Name one to compare with it or fork it later.
      </p>
    );
  return (
    <ul className="studio-history-rows">
      {revisions.map((revision) => {
        const expanded = revision.id === open;
        const date = formatTimestamp(revision.createdAt)?.label;
        return (
          <li key={revision.id}>
            <button
              type="button"
              className="studio-history-row"
              aria-expanded={expanded}
              onClick={() => onToggle(expanded ? "" : revision.id)}
            >
              {expanded ? (
                <ShellDownIcon size={14} />
              ) : (
                <ShellRightIcon size={14} />
              )}
              <span className="studio-history-row-name">
                {revision.name}
                <span className="ui-label">
                  Version {revision.version}
                  {date && ` · ${date}`}
                </span>
              </span>
              {revision.shared && <span className="ui-chip">Shared</span>}
            </button>
            {expanded && (
              <div className="studio-history-row-body">
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={busy}
                  onClick={() => onCompare(revision.id)}
                >
                  Compare with current draft
                </button>
                {comparison}
                <div className="studio-history-fork">
                  <input
                    aria-label="Fork name"
                    maxLength={80}
                    placeholder={`${revision.name} copy`}
                    value={forkName}
                    onChange={(event) => onForkName(event.target.value)}
                  />
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={forkDisabled}
                    onClick={(event) => onFork(revision, event.currentTarget)}
                  >
                    Fork revision
                  </button>
                </div>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
