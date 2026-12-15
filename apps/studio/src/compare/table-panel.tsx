import { useId } from "react";
import { count } from "../overview/format";

export function TablePanel({
  title,
  columns,
  rows,
  className = "",
  description,
  collapsible = false,
}: {
  title: string;
  columns: readonly string[];
  rows: readonly (readonly string[])[];
  className?: string;
  description?: string;
  collapsible?: boolean;
}) {
  const headingId = useId();
  const panelClass = `compare-panel compare-table-panel ${className}`;
  const content = (
    <>
      {description && <p>{description}</p>}
      <div
        className="compare-scroll"
        role="group"
        aria-labelledby={headingId}
        tabIndex={0}
      >
        <table aria-labelledby={headingId}>
          <thead>
            <tr>
              {columns.map((column) => (
                <th scope="col" key={column}>
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(([name, ...values]) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                {values.map((value, index) => (
                  <td key={columns[index + 1]}>{value}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
  return collapsible ? (
    <details className={`${panelClass} compare-change-panel`}>
      <summary id={headingId}>
        {title} ({count(rows.length)})
      </summary>
      {content}
    </details>
  ) : (
    <section className={panelClass} aria-labelledby={headingId}>
      <h3 id={headingId}>{title}</h3>
      {content}
    </section>
  );
}
