import { Field, SelectField } from "@slotbench/ui/field";
import { Button, buttonClassName } from "@slotbench/ui/button";
import * as Dialog from "@radix-ui/react-dialog";
import * as Popover from "@radix-ui/react-popover";
import { useState } from "react";
import { useDisplayFormatters } from "../preferences/format";
import { usePhoneLayout } from "../stage-kit/sticky-chrome";
import type { Readiness } from "./client";
import { useDismissable } from "../stage-kit/dismissal";

type Round = Readiness["rounds"][number];

function RoundChoices({
  rounds,
  searched,
  selected,
  onSelect,
}: {
  rounds: readonly Round[];
  searched?: number | undefined;
  selected: Round;
  onSelect: (ordinal: number) => void;
}) {
  const { formatPayout } = useDisplayFormatters();
  const [query, setQuery] = useState("");
  const [payout, setPayout] = useState("any");
  const [limit, setLimit] = useState(50);
  const normalized = query
    .trim()
    .replace(/^#\s*/u, "")
    .replace(/^0+(?=\d)/u, "");
  const validSeed = /^\d+$/u.test(normalized);
  const found = validSeed
    ? rounds.find((round) => String(round.ordinal) === normalized)
    : undefined;
  const candidates = query.trim() ? (found ? [found] : []) : rounds;
  const matches = candidates.filter((round) => {
    if (payout === "zero") return round.payout === "0";
    if (payout === "win") return round.payout !== "0";
    if (payout === "under")
      return round.payout !== "0" && BigInt(round.payout) < 1_000_000n;
    if (payout === "at-least") return BigInt(round.payout) >= 1_000_000n;
    return true;
  });
  const count = `${rounds.length.toLocaleString()} retained ${rounds.length === 1 ? "round" : "rounds"}${searched === undefined ? "" : ` · ${searched.toLocaleString()} ${searched === 1 ? "seed" : "seeds"} searched`}`;
  const emptyMessage = !query.trim()
    ? "No rounds match the selected payout."
    : !validSeed
      ? "Enter a seed number to search."
      : found
        ? `Seed ${normalized} is outside the selected payout filter.`
        : `Seed ${normalized} is not in this run.`;

  return (
    <div className="studio-export-round-choices">
      <div className="studio-export-round-filters">
        <Field
          type="search"
          aria-label="Seed number"
          placeholder="Seed number"
          inputMode="numeric"
          value={query}
          onChange={(event) => {
            setQuery(event.currentTarget.value);
            setLimit(50);
          }}
        />
        <label>
          <span className="ui-label">Payout</span>
          <SelectField
            aria-label="Payout"
            value={payout}
            onChange={(event) => {
              setPayout(event.currentTarget.value);
              setLimit(50);
            }}
          >
            <option value="any">Any</option>
            <option value="zero">0×</option>
            <option value="win">Any win</option>
            <option value="under">Below 1×</option>
            <option value="at-least">1× or more</option>
          </SelectField>
        </label>
      </div>
      <div
        className="studio-export-round-options"
        role="group"
        aria-label="Matching rounds"
      >
        {matches.slice(0, limit).map((round) => (
          <button
            key={round.ordinal}
            className="ui-row"
            type="button"
            aria-pressed={round.ordinal === selected.ordinal}
            onClick={() => onSelect(round.ordinal)}
          >
            <span>#{String(round.ordinal).padStart(5, "0")}</span>
            <strong>{formatPayout(BigInt(round.payout))}</strong>
          </button>
        ))}
        {limit < matches.length && (
          <Button type="button" onClick={() => setLimit(limit + 50)}>
            Show more rounds
          </Button>
        )}
      </div>
      <div className="studio-export-round-count ui-label" role="status">
        {matches.length === 0 && <p>{emptyMessage}</p>}
        <span>{count}</span>
        {matches.length > 0 && payout !== "any" && (
          <span> · {matches.length.toLocaleString()} matching</span>
        )}
      </div>
      {query && (
        <div className="studio-export-round-clear">
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setQuery("");
              setLimit(50);
            }}
          >
            Clear search
          </Button>
        </div>
      )}
    </div>
  );
}

export function RoundPicker({
  rounds,
  searched,
  selected,
  onSelect,
}: {
  rounds: readonly Round[];
  searched?: number | undefined;
  selected: Round;
  onSelect: (ordinal: number) => void;
}) {
  const { formatPayout } = useDisplayFormatters();
  const phone = usePhoneLayout();
  const [open, setOpen] = useState(false);
  const shown = useDismissable(open, () => setOpen(false));
  const roundLabel = `#${String(selected.ordinal).padStart(5, "0")} · ${formatPayout(BigInt(selected.payout))}`;
  const trigger = (
    <Button
      type="button"
      variant="secondary"
      className="studio-export-round-trigger"
      aria-label={`Round ${roundLabel}`}
    >
      <span className="ui-label">Round</span>
      {roundLabel}
      <span aria-hidden="true">⌄</span>
    </Button>
  );
  const choices = (
    <RoundChoices
      rounds={rounds}
      searched={searched}
      selected={selected}
      onSelect={(ordinal) => {
        onSelect(ordinal);
        setOpen(false);
      }}
    />
  );

  return phone ? (
    <Dialog.Root open={shown} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="studio-export-round-overlay" />
        <Dialog.Content
          className="studio-export-round-sheet"
          aria-describedby={undefined}
        >
          <div className="studio-export-round-sheet-header">
            <Dialog.Title className="ui-heading">Retained rounds</Dialog.Title>
            <Dialog.Close
              type="button"
              className={buttonClassName({ icon: true })}
              aria-label="Close retained rounds"
            >
              ×
            </Dialog.Close>
          </div>
          {choices}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  ) : (
    <Popover.Root open={shown} onOpenChange={setOpen}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="studio-export-round-popover"
          aria-label="Retained rounds"
          align="start"
          sideOffset={6}
          collisionPadding={12}
        >
          {choices}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
