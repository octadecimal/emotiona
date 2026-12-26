import { IconButton } from "@slotbench/ui/button";
import { Chip } from "@slotbench/ui/chip";
import { SelectField } from "@slotbench/ui/field";
import {
  modelValues,
  readRound,
  type Orchestrated,
  type RoundSteps,
} from "mechanaria-studio-editing/round";
import type { SampleRound } from "mechanaria-studio-editing/rounds";
import type { Studio } from "mechanaria-studio-editing/studio";
import { Icon, type IconName } from "mechanaria-studio-parts/icon";
import { useReadable } from "mechanaria-studio-parts/use-readable";
import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";

const icons: Readonly<Record<string, IconName>> = {
  "round-started": "bolt",
  "spin-started": "loop",
  drawn: "target",
  "grid-revealed": "el-reels",
  "win-rules-evaluated": "first",
  "award-applied": "plus",
  "round-completed": "check",
};

export function RoundView({ studio }: { readonly studio: Studio }) {
  const state = useReadable(studio.preview);
  const [picked, setPicked] = useState<string>();
  const round = studio.rounds.find(({ id }) => id === state.round);
  // A round that was just picked is not the preview's round until it is built.
  const chosen =
    state.picture === "building" && picked !== undefined ? picked : state.round;
  if (!round) {
    return (
      <p className="round-view round-empty">
        The round shows here with the preview.
      </p>
    );
  }
  return (
    <div className="round-view">
      <Timeline
        studio={studio}
        round={round}
        select={
          <SelectField
            className="round-select"
            aria-label="Recorded round"
            title="Rounds come from the pinned math package"
            value={chosen}
            onChange={({ target }) => {
              const next = studio.rounds.find(({ id }) => id === target.value);
              if (!next) return;
              setPicked(next.id);
              studio.preview.showRound(next);
            }}
          >
            {studio.rounds.map(({ id, title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </SelectField>
        }
      />
    </div>
  );
}

/**
 * Where the scrubber is: the preview's step, or the step a drag asked for until the next
 * frame. A drag asks only for the newest one, so no jumps queue up.
 */
function useScrubber(studio: Studio, round: string) {
  const { preview } = studio;
  const [dragged, setDragged] = useState<number>();
  const wanted = useRef<number>(undefined);
  const frame = useRef<number>(undefined);
  const forget = () => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
    setDragged(undefined);
  };
  useEffect(
    () => () => {
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      frame.current = undefined;
      setDragged(undefined);
    },
    [round],
  );
  return {
    dragged,
    drag: (to: number) => {
      wanted.current = to;
      setDragged(to);
      frame.current ??= requestAnimationFrame(() => {
        frame.current = undefined;
        setDragged(undefined);
        if (wanted.current !== undefined) preview.jumpTo(wanted.current);
      });
    },
    jump: (to: number) => {
      forget();
      preview.jumpTo(to);
    },
  };
}

function Timeline({
  studio,
  round,
  select,
}: {
  readonly studio: Studio;
  readonly round: SampleRound;
  readonly select: React.ReactNode;
}) {
  const { reading } = useReadable(studio.document);
  const { step, steps, lifecycle, values, playing } = useReadable(
    studio.preview,
  );
  const read = useMemo(
    () => readRound(round, reading.graph),
    [round, reading.graph],
  );
  const { dragged, drag, jump } = useScrubber(studio, round.id);
  const previous = read.stops.findLast((stop) => stop < step);
  const next = read.stops.find((stop) => stop > step);
  const columns = {
    gridTemplateColumns: `repeat(${read.events.length + 1}, minmax(0, 1fr))`,
  };
  const rows = modelValues(values, reading.fields, round.session);
  const over =
    steps > 0 &&
    step === steps &&
    lifecycle === "idle" &&
    rows.length > 0 &&
    rows.every(
      ({ settled, behind }) => settled !== undefined && behind === false,
    );
  const errors = reading.errors.length;

  const onKeyDown = (event: KeyboardEvent) => {
    const to = {
      ArrowLeft: previous,
      ArrowDown: previous,
      PageDown: previous,
      ArrowRight: next,
      ArrowUp: next,
      PageUp: next,
      Home: 0,
      End: read.events.length,
    };
    if (!isKeyOf(to, event.key)) return;
    event.preventDefault();
    const step = to[event.key];
    if (step !== undefined) jump(step);
  };

  return (
    <>
      <div className="round-bar">
        {select}
        <IconButton
          type="button"
          variant="secondary"
          className="round-move"
          label="Previous event"
          title="Previous event"
          aria-disabled={previous === undefined || undefined}
          onClick={() => {
            if (previous !== undefined) jump(previous);
          }}
        >
          <Icon name="prev" />
        </IconButton>
        <IconButton
          type="button"
          variant="secondary"
          className="round-move"
          label="Next event"
          title="Next event"
          aria-disabled={next === undefined || undefined}
          onClick={() => {
            if (next !== undefined) jump(next);
          }}
        >
          <Icon name="next" />
        </IconButton>
        <StepInfo studio={studio} read={read} step={step} playing={playing} />
      </div>
      <div className="round-timeline">
        <div className="round-bands" style={columns} aria-hidden="true">
          <div className="round-band round-band-start" />
          {read.bands.map(({ mode, from, to }) => (
            <div
              key={from}
              className="round-band"
              style={{ gridColumn: `${from + 2} / ${to + 3}` }}
              title={mode}
            >
              {mode}
            </div>
          ))}
        </div>
        <div
          className="round-ticks"
          style={columns}
          role="group"
          aria-label="Events of the round"
        >
          <Tick
            at={0}
            step={step}
            icon="wave"
            short="start"
            name="Step 0, start"
            title="Step 0: before the first event"
            jump={jump}
          />
          {read.events.map((event, index) => (
            <Tick
              key={index}
              at={index + 1}
              step={step}
              icon={icons[event.kind] ?? "dash"}
              short={event.short}
              name={`Step ${index + 1}, ${event.short}: ${event.name}, ${event.mode}`}
              title={`Step ${index + 1}: ${event.name}. ${event.detail}`}
              unanswered={
                event.answers.length === 0 && event.claimedBy.length === 0
              }
              jump={jump}
            />
          ))}
        </div>
        <input
          className="round-scrub"
          type="range"
          min={0}
          max={read.events.length}
          step={1}
          value={dragged ?? step}
          aria-label="Scrub through the recorded round"
          aria-valuetext={valueText(dragged ?? step, read)}
          onChange={({ target }) => drag(Number(target.value))}
          onKeyDown={onKeyDown}
        />
      </div>
      <table className="round-model" aria-label="Game model">
        <thead>
          <tr>
            <th scope="col">Game model</th>
            {rows.map(({ name }) => (
              <th key={name} scope="col">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th
              scope="row"
              title="What the server knows: fixed when the round arrives"
            >
              Settled
            </th>
            {rows.map(({ name, settled }) => (
              <Value key={name} value={settled} />
            ))}
          </tr>
          <tr>
            <th scope="row" title="What the player has seen so far">
              Shown
            </th>
            {rows.map(({ name, shown, behind }) => (
              <Value key={name} value={shown} behind={behind} />
            ))}
          </tr>
        </tbody>
      </table>
      <div className="round-foot">
        {over ? (
          <>
            <span className="round-ok">
              <Icon name="check" />
            </span>
            <span>
              The round is over and every shown value equals its settled value.
            </span>
          </>
        ) : (
          <span>
            Scrubbing snaps every module to the model at that step. Amber values
            have not been shown to the player yet.
          </span>
        )}
        {errors > 0 && (
          <Chip variant="danger" className="round-blocked">
            <Icon name="error" />
            Play is blocked by {errors} error{errors === 1 ? "" : "s"}
          </Chip>
        )}
      </div>
    </>
  );
}

function isKeyOf<T extends object>(
  object: T,
  key: PropertyKey,
): key is keyof T {
  return Object.hasOwn(object, key);
}

function valueText(step: number, { events }: RoundSteps): string {
  const event = events[step - 1];
  return event
    ? `Step ${step} of ${events.length}, ${event.mode}, ${event.name}`
    : `Step ${step} of ${events.length}, before the first event`;
}

function Tick({
  at,
  step,
  icon,
  short,
  name,
  title,
  unanswered,
  jump,
}: {
  readonly at: number;
  readonly step: number;
  readonly icon: IconName;
  readonly short: string;
  readonly name: string;
  readonly title: string;
  readonly unanswered?: boolean;
  readonly jump: (step: number) => void;
}) {
  return (
    <button
      type="button"
      className="round-tick"
      data-past={at < step || undefined}
      data-unanswered={unanswered || undefined}
      aria-current={at === step ? "step" : undefined}
      aria-label={unanswered ? `${name}, no orchestration` : name}
      title={title}
      onClick={() => jump(at)}
    >
      <Icon name={icon} />
      <small>{short}</small>
    </button>
  );
}

function StepInfo({
  studio,
  read,
  step,
  playing,
}: {
  readonly studio: Studio;
  readonly read: RoundSteps;
  readonly step: number;
  readonly playing: boolean;
}) {
  const event = read.events[step - 1];
  const runs = event?.answers.filter((answer) => answer.runs) ?? [];
  const nothing = event?.answers.filter((answer) => !answer.runs) ?? [];
  return (
    <div className="round-step" aria-live={playing ? "off" : "polite"}>
      <b>
        Step {step} of {read.events.length}
      </b>
      {event ? (
        <>
          <Chip className="round-mode">{event.mode}</Chip>
          <code>{event.name}</code>
          <span className="round-detail" title={event.detail}>
            {event.detail}
          </span>
          {event.claimedBy.length > 0 ? (
            <Links studio={studio} word="claimed by" to={event.claimedBy} />
          ) : (
            <>
              {runs.length > 0 && (
                <Links studio={studio} word="runs" to={runs} />
              )}
              {nothing.length > 0 && (
                <Links studio={studio} word="answered by" to={nothing} />
              )}
              {event.answers.length === 0 && (
                <Chip variant="danger">
                  <Icon name="error" />
                  no orchestration
                </Chip>
              )}
            </>
          )}
        </>
      ) : (
        <span className="round-detail">Nothing has been shown yet.</span>
      )}
    </div>
  );
}

function Links({
  studio,
  word,
  to,
}: {
  readonly studio: Studio;
  readonly word: string;
  readonly to: readonly Orchestrated[];
}) {
  return (
    <>
      <span className="round-word">{word}</span>
      {to.map(({ at, title }) => {
        const target = { kind: "orchestration", at } as const;
        const content = (
          <>
            <Icon name="orch" />
            <span>{title}</span>
          </>
        );
        return studio.selection.canOpen(target) ? (
          <button
            key={at}
            type="button"
            className="round-link"
            title={title}
            onClick={() => studio.selection.open(target)}
          >
            {content}
          </button>
        ) : (
          <span key={at} className="round-link" title={title}>
            {content}
          </span>
        );
      })}
    </>
  );
}

function Value({
  value,
  behind = false,
}: {
  readonly value: string | undefined;
  readonly behind?: boolean;
}) {
  if (value === undefined) {
    return (
      <td data-missing="">
        <span aria-hidden="true">—</span>
        <span className="ui-sr-only">missing</span>
      </td>
    );
  }
  return (
    <td
      data-behind={behind || undefined}
      title={behind ? "Behind settled" : ""}
    >
      {value}
      {behind && <span className="ui-sr-only">, behind settled</span>}
    </td>
  );
}
