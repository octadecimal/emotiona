import { useEffect, useId, useMemo, useState } from "react";
import { dispositionLabel } from "../round-contract/win-rules";
import { eventTitle, formatAmount, projectFrame } from "./frame";
import type { PlaybackEvent, RoundPlayback } from "./source";
import "./player.css";

function Stat({ label, value }: { label: string; value: string }) {
  const id = useId();
  return (
    <div>
      <dt id={id}>{label}</dt>
      <dd aria-labelledby={id}>{value}</dd>
    </div>
  );
}

function EventDetails({ event }: { event: PlaybackEvent }) {
  const { payload } = event;
  switch (payload.kind) {
    case "award-applied":
      return (
        <>
          {"requested" in payload && payload.requested !== event.delta && (
            <Stat
              label="Award requested"
              value={formatAmount(payload.requested)}
            />
          )}
          <Stat label="Award credited" value={formatAmount(event.delta)} />
        </>
      );
    case "drawn":
      return (
        <>
          <Stat
            label="Accepted draw"
            value={`${payload.value} (range 0–${payload.bound - 1})`}
          />
          <Stat label="Rejected words" value={String(payload.rejected)} />
        </>
      );
    case "win-rules-evaluated":
      return payload.candidates.map((candidate) => (
        <Stat
          key={candidate.id}
          label={[candidate.ruleId, candidate.lineId, candidate.symbolId]
            .filter(Boolean)
            .join(" · ")}
          value={
            formatAmount(candidate.amount) +
            " · " +
            (candidate.disposition === "accepted"
              ? "Accepted"
              : dispositionLabel[candidate.disposition])
          }
        />
      ));
    case "wins-evaluated":
      return payload.wins.map(({ lineId, amount }) => (
        <Stat key={lineId} label={lineId} value={formatAmount(amount)} />
      ));
    case "variable-set":
      return <Stat label="Scope" value={payload.scope} />;
    default:
      return null;
  }
}

export function RoundPlayer({ playback }: { playback: RoundPlayback }) {
  // A new trace starts paused at its first event, even if the old one was playing.
  const [identity, setIdentity] = useState({ playback, revision: 0 });
  if (identity.playback !== playback) {
    setIdentity({ playback, revision: identity.revision + 1 });
  }
  return <PlaybackSession key={identity.revision} playback={playback} />;
}

function PlaybackSession({ playback }: { playback: RoundPlayback }) {
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [announcement, setAnnouncement] = useState("");
  const last = playback.events.length - 1;
  const current = playback.events[cursor];
  const titleId = useId();
  const frame = useMemo(
    () => current && projectFrame(playback, current),
    [playback, current],
  );
  const eventOptions = useMemo(
    () =>
      playback.events.map((event) => (
        <option key={event.sequence} value={event.sequence}>
          {event.sequence + 1}. {eventTitle(event.payload)}
          {event.delta > 0n ? ` (+${formatAmount(event.delta)})` : ""}
        </option>
      )),
    [playback.events],
  );

  useEffect(() => {
    if (!playing || cursor === last) return;
    const timeout = window.setTimeout(() => {
      const next = cursor + 1;
      setCursor(next);
      if (next === last) setPlaying(false);
    }, 900 / speed);
    return () => window.clearTimeout(timeout);
  }, [cursor, last, playing, speed]);

  function seek(next: number, announce = false) {
    const event = playback.events[next];
    setAnnouncement(
      announce && event
        ? `Event ${next + 1} of ${last + 1}, ${eventTitle(event.payload)}`
        : "",
    );
    setPlaying(false);
    setCursor(next);
  }

  function togglePlayback() {
    setAnnouncement("");
    if (!playing && cursor === last) setCursor(0);
    setPlaying(!playing);
  }

  if (!current || !frame) return null;
  const { grid, reveal, forced, positions, variables } = frame;

  return (
    <section className="round-player" aria-labelledby={titleId}>
      <header className="round-player-heading">
        <h2 id={titleId}>{playback.label}</h2>
        <span>
          Event {cursor + 1} of {last + 1}
        </span>
      </header>
      <div className="round-player-display">
        <div className="round-player-board">
          {grid ? (
            <>
              {forced && (
                <strong className="round-player-forced">Forced grid</strong>
              )}
              <table
                key={reveal}
                aria-label="Visible grid"
                className="round-player-grid"
              >
                <tbody>
                  {[0, 1, 2].map((row) => (
                    <tr key={row}>
                      {grid.columns.map((column, reel) => {
                        const symbol = column[row];
                        const accepted = positions.has(`${reel},${row}`);
                        return (
                          <td
                            key={reel}
                            data-accepted={accepted}
                            aria-label={
                              accepted
                                ? `${symbol}, accepted position`
                                : undefined
                            }
                          >
                            {accepted && <span aria-hidden="true">✓ </span>}
                            {symbol}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              <dl className="round-player-stats">
                {"stops" in grid && (
                  <Stat label="Accepted stops" value={grid.stops.join(", ")} />
                )}
              </dl>
            </>
          ) : (
            <p className="round-player-empty">Waiting for a grid reveal.</p>
          )}
        </div>
        <div className="round-player-detail">
          <h3>{eventTitle(current.payload)}</h3>
          <span role="status" className="sr-only">
            {announcement}
          </span>
          <dl className="round-player-stats">
            <Stat
              label="Round total"
              value={formatAmount(current.runningTotal)}
            />
            <Stat label="Mode" value={current.modePath.join(" › ")} />
            <EventDetails event={current} />
          </dl>
          {Object.entries(variables).map(([scope, entries]) =>
            entries && entries.size > 0 ? (
              <div key={scope} className="round-player-variables">
                <h4>{scope} state</h4>
                <dl className="round-player-stats">
                  {[...entries].map(([id, variable]) => (
                    <Stat
                      key={id}
                      label={id}
                      value={
                        variable.type === "amount"
                          ? formatAmount(variable.value)
                          : String(variable.value)
                      }
                    />
                  ))}
                </dl>
              </div>
            ) : null,
          )}
        </div>
      </div>
      <label className="round-player-seek">
        Round event
        <input
          type="range"
          min={0}
          max={last}
          value={cursor}
          aria-valuetext={`Event ${cursor + 1} of ${last + 1}, ${eventTitle(current.payload)}`}
          onChange={(event) => seek(event.currentTarget.valueAsNumber)}
        />
      </label>
      <div className="round-player-controls">
        <button
          type="button"
          onClick={() => seek(cursor - 1, true)}
          disabled={cursor === 0}
        >
          Previous
        </button>
        <button
          type="button"
          className="round-player-play"
          onClick={togglePlayback}
        >
          {playing ? "Pause" : cursor === last ? "Replay" : "Play"}
        </button>
        <button
          type="button"
          onClick={() => seek(cursor + 1, true)}
          disabled={cursor === last}
        >
          Next
        </button>
        <button type="button" onClick={() => seek(0, true)}>
          Restart
        </button>
        <label>
          Speed
          <select
            value={speed}
            onChange={(event) => setSpeed(Number(event.currentTarget.value))}
          >
            <option value={0.5}>0.5×</option>
            <option value={1}>1×</option>
            <option value={2}>2×</option>
            <option value={4}>4×</option>
          </select>
        </label>
      </div>
      <label className="round-player-stream">
        Event stream
        <select
          size={5}
          value={cursor}
          onChange={(event) => seek(Number(event.currentTarget.value))}
        >
          {eventOptions}
        </select>
      </label>
    </section>
  );
}
