import { Button } from "@slotbench/ui/button";
import { useLayoutEffect, useId, useState } from "react";
import type { ReactNode } from "react";

const LIMIT = 5;

export function OpsRows<T>({
  rows,
  reveal,
  children,
}: {
  rows: readonly T[];
  reveal?: object | undefined;
  children: (visibleRows: readonly T[], id: string) => ReactNode;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  useLayoutEffect(() => {
    if (reveal) setExpanded(true);
  }, [reveal]);

  return (
    <>
      {children(expanded ? rows : rows.slice(0, LIMIT), id)}
      {rows.length > LIMIT && (
        <div className="ops-list-footer">
          <span className="ui-label">
            Showing {expanded ? rows.length : LIMIT} of {rows.length}
          </span>
          <Button
            type="button"
            className="button-quiet"
            aria-controls={id}
            aria-expanded={expanded}
            onClick={() => setExpanded((all) => !all)}
          >
            {expanded ? "Show less" : "Show all"}
          </Button>
        </div>
      )}
    </>
  );
}
