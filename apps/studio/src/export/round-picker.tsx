import * as Dialog from "@radix-ui/react-dialog";
import * as Popover from "@radix-ui/react-popover";
import { useState } from "react";
import { useDisplayFormatters } from "../preferences/format";
import { usePhoneLayout } from "../stage-kit/sticky-chrome";
import type { Readiness } from "./client";

type Round = Readiness["rounds"][number];

function RoundChoices({
  rounds,
  selected,
  onSelect,
}: {
  rounds: readonly Round[];
  selected: Round;
  onSelect: (ordinal: number) => void;
}) {
  const { formatPayout } = useDisplayFormatters();
  const [query, setQuery] = useState("");
  const [payout, setPayout] = useState("any");
  const [limit, setLimit] = useState(50);
  const seedNumber = query
    .trim()
    .replace(/^#\s*/u, "")
    .replace(/^0+(?=\d)/u, "");
  const matches = rounds.filter((round) => {
    if (!String(round.ordinal).includes(seedNumber)) return false;
    if (payout === "zero") return round.payout === "0";
    if (payout === "win") return round.payout !== "0";
    if (payout === "under")
      return round.payout !== "0" && BigInt(round.payout) < 1_000_000n;
    if (payout === "at-least") return BigInt(round.payout) >= 1_000_000n;
    return true;
  });

  return (
    <div className="studio-export-round-choices">
      <div className="studio-export-round-filters">
        <input
          className="ui-field"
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
          <select
            className="ui-field"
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
          </select>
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
          <button
            className="button"
            type="button"
            onClick={() => setLimit(limit + 50)}
          >
            Show more rounds
          </button>
        )}
      </div>
      <div className="studio-export-round-count ui-label" role="status">
        {matches.length === 0
          ? "No rounds match your search and payout filter."
          : query || payout !== "any"
            ? `${matches.length.toLocaleString()} of ${rounds.length.toLocaleString()} retained rounds`
            : `${rounds.length.toLocaleString()} retained rounds`}
      </div>
    </div>
  );
}

export function RoundPicker({
  rounds,
  selected,
  onSelect,
}: {
  rounds: readonly Round[];
  selected: Round;
  onSelect: (ordinal: number) => void;
}) {
  const { formatPayout } = useDisplayFormatters();
  const phone = usePhoneLayout();
  const [open, setOpen] = useState(false);
  const roundLabel = `#${String(selected.ordinal).padStart(5, "0")} · ${formatPayout(BigInt(selected.payout))}`;
  const trigger = (
    <button
      type="button"
      className="button button-secondary studio-export-round-trigger"
      aria-label={`Round ${roundLabel}`}
    >
      <span className="ui-label">Round</span>
      {roundLabel}
      <span aria-hidden="true">⌄</span>
    </button>
  );
  const choices = (
    <RoundChoices
      rounds={rounds}
      selected={selected}
      onSelect={(ordinal) => {
        onSelect(ordinal);
        setOpen(false);
      }}
    />
  );

  return phone ? (
    <Dialog.Root open={open} onOpenChange={setOpen}>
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
              className="button button-icon"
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
    <Popover.Root open={open} onOpenChange={setOpen}>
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
