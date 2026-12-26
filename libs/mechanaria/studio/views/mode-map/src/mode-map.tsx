import { Chip, Dot } from "@slotbench/ui/chip";
import {
  currentEvent,
  readModeMap,
  type MapAnswer,
  type MapMode,
  type MapRow,
  type MapStart,
  type ModeMapView as ModeMapData,
} from "mechanaria-studio-editing/mode-map";
import type { Studio } from "mechanaria-studio-editing/studio";
import { Icon, type IconName } from "mechanaria-studio-parts/icon";
import { useReadable } from "mechanaria-studio-parts/use-readable";
import { useId, useMemo } from "react";

// The Round view gives each event the same icon. The two lists can be joined.
const icons: Readonly<Record<string, IconName>> = {
  "round-started": "bolt",
  "spin-started": "loop",
  drawn: "target",
  "grid-revealed": "el-reels",
  "win-rules-evaluated": "first",
  "award-applied": "plus",
  "round-completed": "check",
};

const states = {
  loading: ["Loading", "Not designed yet."],
  idle: ["Idle", "Waiting for the player."],
  waiting: ["Waiting for the round", "The backend picks and settles a round."],
  presenting: [
    "Presenting",
    "The engine walks the recorded round, event by event.",
  ],
} as const;

/** The tab's title, with a mark while an event has no answer. */
export function ModeMapLabel({ studio }: { readonly studio: Studio }) {
  const { missing } = useModeMap(studio);
  return (
    <span className="mode-map-label">
      <span>
        Mode map
        {missing && (
          <span className="ui-sr-only"> (an event has no orchestration)</span>
        )}
      </span>
      {missing && (
        <span className="mode-map-bad" aria-hidden="true">
          <Icon name="error" />
        </span>
      )}
    </span>
  );
}

export function ModeMapView({ studio }: { readonly studio: Studio }) {
  const map = useModeMap(studio);
  const { game } = useReadable(studio.document);
  const preview = useReadable(studio.preview);
  const current = currentEvent(studio.rounds, preview);
  const modesId = useId();
  return (
    <div className="mode-map">
      <div className="mode-map-head">
        <Chip>
          <Icon name="lock" />
          Generated
        </Chip>
        <p>
          Drawn from the engine lifecycle and from{" "}
          <span className="mode-map-math" title={game.math.identity}>
            math {game.math.identity.slice(0, 7)}
          </span>
          . Nobody draws this map. You decide what each event does.
        </p>
      </div>
      <ol className="mode-map-life" aria-label="Lifecycle">
        {map.states.map((state) => {
          const [title, about] = states[state];
          return (
            <li
              key={state}
              className="mode-map-state"
              aria-current={preview.lifecycle === state ? "step" : undefined}
            >
              <h2>{title}</h2>
              <p>{about}</p>
              {state === "idle" && map.idle.length > 0 && (
                <ul>
                  {map.idle.map((start) => (
                    <Start key={start.at} studio={studio} start={start} />
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
      <div className="mode-map-back">
        <span>round complete, shown equals settled</span>
      </div>
      <section className="mode-map-modes" aria-labelledby={modesId}>
        <div className="mode-map-modes-head">
          <h2 className="ui-eyebrow" id={modesId}>
            Modes in the math package
          </h2>
          <Chip className="mode-map-emotiona">
            <Dot />
            Emotiona
          </Chip>
          <p>
            {map.modes.length === 1
              ? "Each mode lists the events the package records there."
              : "Each mode lists every event that the package records."}
          </p>
        </div>
        <div className="mode-map-grid">
          {map.modes.map((mode) => (
            <Mode
              key={mode.mode}
              studio={studio}
              mode={mode}
              only={map.modes.length === 1}
              current={current?.mode === mode.mode ? current.kind : undefined}
            />
          ))}
        </div>
      </section>
      {map.anytime.length > 0 && (
        <section className="mode-map-anytime">
          <h2>At any time</h2>
          <ul>
            {map.anytime.map((start) => (
              <Start
                key={start.at}
                studio={studio}
                start={start}
                note="starts from outside the round"
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function useModeMap(studio: Studio): ModeMapData {
  const { game, reading } = useReadable(studio.document);
  return useMemo(() => readModeMap({ game, reading }), [game, reading]);
}

function Mode({
  studio,
  mode: { mode, name, rows },
  only,
  current,
}: {
  readonly studio: Studio;
  readonly mode: MapMode;
  readonly only: boolean;
  /** The kind of the current event, when it is of this mode. */
  readonly current: string | undefined;
}) {
  const id = useId();
  return (
    <section
      className="mode-map-mode"
      aria-labelledby={id}
      aria-current={current === undefined ? undefined : "true"}
    >
      <div className="mode-map-mode-head">
        <Dot className="mode-map-emotiona-dot" />
        <h3 id={id}>{name}</h3>
        <small>{mode}</small>
      </div>
      <ul>
        {rows.map((row) => (
          <Row
            key={row.kind}
            studio={studio}
            row={row}
            where={only ? ` in ${name}` : ""}
            current={current === row.kind}
          />
        ))}
      </ul>
    </section>
  );
}

function Row({
  studio,
  row: { kind, name, answered, by, claimedBy, sharedWith },
  where,
  current,
}: {
  readonly studio: Studio;
  readonly row: MapRow;
  readonly where: string;
  readonly current: boolean;
}) {
  const missing = answered === "missing";
  return (
    <li
      className="mode-map-row"
      data-answered={answered}
      aria-current={current ? "true" : undefined}
    >
      {missing && (
        <span className="mode-map-bad" aria-hidden="true">
          <Icon name="error" />
        </span>
      )}
      <span className="mode-map-event">
        <Icon name={icons[kind] ?? "dash"} />
        {name}
      </span>
      <span className="mode-map-arrow" aria-hidden="true">
        →
      </span>
      <div className="mode-map-answers">
        {missing && <b>No orchestration</b>}
        {answered === "nothing" && (
          <span className="mode-map-nothing">Answered with nothing</span>
        )}
        {by.map((answer) => (
          <div className="mode-map-answer" key={answer.at}>
            {by.length > 1 && (
              <span className="mode-map-phase">{answer.phase}</span>
            )}
            <Orchestrated studio={studio} {...answer} />
          </div>
        ))}
        {claimedBy.map((answer) => (
          <Claim key={answer.at} studio={studio} answer={answer} />
        ))}
      </div>
      {sharedWith !== undefined && (
        <Chip
          variant="outline"
          className="mode-map-shared"
          title={`The same orchestration answers this event in ${sharedWith}`}
        >
          shared
        </Chip>
      )}
      {missing && (
        <p>
          The math package records this event{where}. The game cannot run until
          something answers it.
        </p>
      )}
    </li>
  );
}

function Claim({
  studio,
  answer,
}: {
  readonly studio: Studio;
  readonly answer: MapAnswer;
}) {
  return (
    <div className="mode-map-answer">
      <span className="mode-map-phase">claimed by</span>
      <Orchestrated studio={studio} {...answer} />
    </div>
  );
}

function Start({
  studio,
  start: { source, title, at },
  note,
}: {
  readonly studio: Studio;
  readonly start: MapStart;
  readonly note?: string;
}) {
  return (
    <li className="mode-map-row">
      <span className="mode-map-source">{source}</span>
      <span className="mode-map-arrow" aria-hidden="true">
        →
      </span>
      <Orchestrated studio={studio} at={at} title={title} />
      {note !== undefined && <span className="mode-map-note">{note}</span>}
    </li>
  );
}

/** An orchestration: a button where a view can open it, and plain text until then. */
function Orchestrated({
  studio,
  at,
  title,
}: {
  readonly studio: Studio;
  readonly at: string;
  readonly title: string;
}) {
  const { opened } = useReadable(studio.selection);
  const target = { kind: "orchestration", at } as const;
  const content = (
    <>
      <Icon name="orch" />
      <span>{title}</span>
    </>
  );
  if (!studio.selection.canOpen(target)) {
    return (
      <span className="mode-map-text" title={title}>
        {content}
      </span>
    );
  }
  return (
    <button
      type="button"
      className="mode-map-link"
      title={title}
      aria-current={
        opened?.kind === "orchestration" && opened.at === at
          ? "true"
          : undefined
      }
      onClick={() => studio.selection.open(target)}
    >
      {content}
    </button>
  );
}
