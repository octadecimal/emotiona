import { useId, useState } from "react";
import type { PlaybackPoint } from "./history";

export const count = new Intl.NumberFormat("en-US");
export const rate = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2,
});
const rtp = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});

function percent(value: number | null) {
  return value === null ? "—" : `${rtp.format(value)}%`;
}

const divisions = [0, 0.25, 0.5, 0.75, 1];
const width = 800;
const height = 200;

export function PlaybackChart({
  budget,
  target,
  cursor,
  points,
}: {
  budget: number;
  target: number;
  cursor: PlaybackPoint;
  points: readonly PlaybackPoint[];
}) {
  const candidateGradient = useId();
  const retainedGradient = useId();
  const [showData, setShowData] = useState(false);
  let low = target;
  let high = target;
  for (const point of points) {
    low = Math.min(
      low,
      point.candidateRtp ?? target,
      point.retainedRtp ?? target,
    );
    high = Math.max(
      high,
      point.candidateRtp ?? target,
      point.retainedRtp ?? target,
    );
  }
  low = Math.max(0, Math.floor(low / 5) * 5 - (high - low < 5 ? 5 : 0));
  high = Math.max(low + 5, Math.ceil(high / 5) * 5);
  const x = (draw: number) => (budget === 0 ? 0 : (draw / budget) * width);
  const y = (value: number) => ((high - value) / (high - low)) * height;

  function trace(key: "candidateRtp" | "retainedRtp") {
    const coordinates = points.flatMap((point) => {
      const value = point[key];
      return value === null ? [] : [[x(point.draw), y(value)] as const];
    });
    const [first] = coordinates;
    return {
      line: coordinates
        .map(([px, py], index) => `${index ? "L" : "M"}${px},${py}`)
        .join(" "),
      area:
        first && coordinates.length > 1
          ? `L${x(cursor.draw)},${height} L${first[0]},${height} Z`
          : "",
    };
  }

  const candidates = trace("candidateRtp");
  const retained = trace("retainedRtp");

  return (
    <div className="playback-chart">
      <div className="playback-section-head">
        <h3>Running RTP</h3>
        <ul className="playback-legend">
          <li>
            <i
              className="playback-mark playback-candidate"
              aria-hidden="true"
            />{" "}
            Raw {percent(cursor.candidateRtp)}
          </li>
          <li>
            <i className="playback-mark playback-kept" aria-hidden="true" />{" "}
            Kept {percent(cursor.retainedRtp)}
          </li>
        </ul>
      </div>
      <div className="playback-plot" aria-hidden="true">
        <div className="playback-y-axis">
          {divisions.map((part) => (
            <span key={part} style={{ top: `${part * 100}%` }}>
              {rate.format(high - part * (high - low))}%
            </span>
          ))}
        </div>
        <div className="playback-svg">
          <svg
            width="100%"
            height="100%"
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
          >
            <defs>
              <linearGradient id={candidateGradient} x2="0" y2="1">
                <stop stopColor="var(--playback-candidate)" stopOpacity=".22" />
                <stop
                  offset="100%"
                  stopColor="var(--playback-candidate)"
                  stopOpacity="0"
                />
              </linearGradient>
              <linearGradient id={retainedGradient} x2="0" y2="1">
                <stop stopColor="var(--playback-kept)" stopOpacity=".23" />
                <stop
                  offset="100%"
                  stopColor="var(--playback-kept)"
                  stopOpacity="0"
                />
              </linearGradient>
            </defs>
            {divisions.map((part) => (
              <path
                key={part}
                className="playback-grid-line"
                d={`M0,${part * height} H${width}`}
              />
            ))}
            {candidates.area && (
              <path
                d={candidates.line + candidates.area}
                fill={`url(#${candidateGradient})`}
              />
            )}
            {retained.area && (
              <path
                d={retained.line + retained.area}
                fill={`url(#${retainedGradient})`}
              />
            )}
            <path
              className="playback-target-line"
              d={`M0,${y(target)} H${width}`}
            />
            <path className="playback-raw-line" d={candidates.line} />
            <path className="playback-kept-line" d={retained.line} />
            {cursor.draw > 0 && (
              <path
                className="playback-cursor-line"
                d={`M${x(cursor.draw)},0 V${height}`}
              />
            )}
          </svg>
          {cursor.candidateRtp !== null && (
            <span
              className="playback-dot playback-candidate"
              style={{
                left: `${(x(cursor.draw) / width) * 100}%`,
                top: `${(y(cursor.candidateRtp) / height) * 100}%`,
              }}
            />
          )}
          {cursor.retainedRtp !== null && (
            <span
              className="playback-dot playback-kept"
              style={{
                left: `${(x(cursor.draw) / width) * 100}%`,
                top: `${(y(cursor.retainedRtp) / height) * 100}%`,
              }}
            />
          )}
          <span
            className="playback-target"
            style={{ top: `${(y(target) / height) * 100}%` }}
          >
            {rate.format(target)}% target
          </span>
        </div>
        <div className="playback-x-axis">
          {(budget >= 4 ? divisions : [0, 1]).map((part) => (
            <span key={part}>{compact.format(Math.round(budget * part))}</span>
          ))}
        </div>
      </div>
      <details
        className="playback-data"
        onToggle={(event) => setShowData(event.currentTarget.open)}
      >
        <summary>Running RTP data</summary>
        {showData && (
          <RtpTable budget={budget} target={target} points={points} />
        )}
      </details>
    </div>
  );
}

function RtpTable({
  budget,
  target,
  points,
}: {
  budget: number;
  target: number;
  points: readonly PlaybackPoint[];
}) {
  return (
    <div className="playback-table">
      <p>
        Target {rate.format(target)}% · {count.format(budget)} draw budget
      </p>
      {points.length > 0 ? (
        <table>
          <caption>Plotted draws through the current cursor</caption>
          <thead>
            <tr>
              <th scope="col">Draw</th>
              <th scope="col">Candidate RTP</th>
              <th scope="col">Retained RTP</th>
            </tr>
          </thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.draw}>
                <th scope="row">{count.format(point.draw)}</th>
                <td>{percent(point.candidateRtp)}</td>
                <td>{percent(point.retainedRtp)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>RTP is unavailable before the first draw.</p>
      )}
    </div>
  );
}
