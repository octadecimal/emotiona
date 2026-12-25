import { useId, useState } from "react";
import type { ReleaseEntry } from "./snapshot";
import "./release-history.css";

const repository = "https://github.com/octadecimal/slotbench";
const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

function displaySubject(subject: string) {
  const withoutPrefix = subject.replace(
    /^[a-z][a-z\d-]*(?:\([^\r\n)]+\))?!?:\s+/,
    "",
  );
  if (withoutPrefix === subject) return subject;
  return withoutPrefix.charAt(0).toUpperCase() + withoutPrefix.slice(1);
}

function ReleaseRow({ entry }: { entry: ReleaseEntry }) {
  const commitsId = useId();
  const [expanded, setExpanded] = useState(false);
  const version = `v${entry.version}`;
  const info = (
    <>
      <strong className="release-row-version">{version}</strong>{" "}
      <span className="release-row-summary">
        {displaySubject(entry.summary)}
      </span>
    </>
  );

  return (
    <article className="release-row">
      {entry.subjects.length > 1 ? (
        <button
          type="button"
          className="release-row-content release-disclosure"
          aria-expanded={expanded}
          aria-controls={commitsId}
          onClick={() => setExpanded(!expanded)}
        >
          {info}{" "}
          <span className="release-commit-count">
            {entry.subjects.length} commits
          </span>
        </button>
      ) : (
        <div className="release-row-content">{info}</div>
      )}
      {entry.pr ? (
        <a
          className="release-link"
          href={`${repository}/pull/${entry.pr}`}
          target="_blank"
          rel="noopener"
          aria-label={`Pull request #${entry.pr}`}
        >
          #{entry.pr}
        </a>
      ) : (
        <a
          className="release-link"
          href={`${repository}/commit/${entry.sha}`}
          target="_blank"
          rel="noopener"
          aria-label={`Commit for ${version}`}
        >
          Commit
        </a>
      )}
      {entry.subjects.length > 1 && (
        <ul
          className="release-subjects"
          id={commitsId}
          hidden={!expanded}
          aria-label={`Commits in ${version}`}
          tabIndex={0}
        >
          {entry.subjects.map((subject, index) => (
            <li key={index}>{displaySubject(subject)}</li>
          ))}
        </ul>
      )}
    </article>
  );
}

export function ReleaseList({ entries }: { entries: readonly ReleaseEntry[] }) {
  const groups: { date: string; releases: ReleaseEntry[]; lastSha: string }[] =
    [];
  for (const entry of entries) {
    const group = groups.at(-1);
    if (group?.date === entry.date) {
      group.releases.push(entry);
      group.lastSha = entry.sha;
    } else {
      groups.push({ date: entry.date, releases: [entry], lastSha: entry.sha });
    }
  }

  return (
    <div
      className="release-list"
      role="region"
      aria-label="Release history"
      tabIndex={0}
    >
      {groups.map(({ date, releases, lastSha }) => (
        <section className="release-date" key={lastSha}>
          <h3>
            <time dateTime={date}>{dateFormat.format(new Date(date))}</time>
          </h3>
          {releases.map((entry) => (
            <ReleaseRow key={entry.sha} entry={entry} />
          ))}
        </section>
      ))}
    </div>
  );
}
