import { useState } from "react";
import { count } from "../overview/format";
import "./exact-returns.css";

export interface ExactReturnRow {
  readonly label: string;
  readonly quota: number;
  readonly retainedCount: number;
  readonly candidateCount?: number;
  readonly fillAt?: number | null;
  readonly unseen?: boolean;
  readonly onOpen?: () => void;
}

const pageSize = 12;

export function ExactReturns({
  rows,
  title = "Exact payout details",
  planned = false,
}: {
  rows: readonly ExactReturnRow[];
  title?: string;
  planned?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, pages - 1);
  const candidates = rows[0]?.candidateCount !== undefined;
  const fill = rows[0]?.fillAt !== undefined;
  return (
    <details
      className="exact-return-details"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{title}</summary>
      {open && (
        <>
          <div
            className="exact-return-scroll"
            tabIndex={0}
            role="region"
            aria-label={title}
          >
            <table>
              <caption className="sr-only">{title}</caption>
              <thead>
                <tr>
                  <th scope="col">Payout</th>
                  {candidates && <th scope="col">Candidates</th>}
                  {!planned && <th scope="col">Retained</th>}
                  <th scope="col">Quota</th>
                  {!planned && <th scope="col">Missing</th>}
                  {fill && <th scope="col">Filled at draw</th>}
                </tr>
              </thead>
              <tbody>
                {rows
                  .slice(current * pageSize, (current + 1) * pageSize)
                  .map((row) => (
                    <tr key={row.label}>
                      <th scope="row">
                        {row.onOpen ? (
                          <button
                            className="button button-quiet"
                            type="button"
                            aria-label={`Open bucket ${row.label}`}
                            onClick={row.onOpen}
                          >
                            {row.label}
                          </button>
                        ) : (
                          row.label
                        )}
                        {row.unseen && <small> · Unseen in forecast</small>}
                      </th>
                      {candidates && <td>{count(row.candidateCount ?? 0)}</td>}
                      {!planned && <td>{count(row.retainedCount)}</td>}
                      <td>{count(row.quota)}</td>
                      {!planned && (
                        <td>{count(row.quota - row.retainedCount)}</td>
                      )}
                      {fill && <td>{row.fillAt ? count(row.fillAt) : "—"}</td>}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          {pages > 1 && (
            <div className="exact-return-pages" aria-label="Exact payout pages">
              <button
                className="button button-secondary"
                type="button"
                disabled={current === 0}
                onClick={() => setPage(current - 1)}
              >
                Previous
              </button>
              <span role="status">
                Page {current + 1} of {pages}
              </span>
              <button
                className="button button-secondary"
                type="button"
                disabled={current + 1 === pages}
                onClick={() => setPage(current + 1)}
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </details>
  );
}
