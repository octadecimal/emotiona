import { useCallback } from "react";
import { createPortal } from "react-dom";
import type { ReactNode } from "react";
import { signal, useStudioValue } from "../model/draft";
import type { StudioDraft, StudioSelection } from "../model/draft";
import type { LinesDraft } from "../model/lines-draft";

export interface RoundInspector {
  draft: StudioDraft<LinesDraft>;
  inspect: (selection: StudioSelection) => void;
  selected: StudioSelection | null;
  disabled: boolean;
}

const outlets = new WeakMap<
  StudioDraft<LinesDraft>,
  ReturnType<typeof signal<HTMLDivElement | null>>
>();

function inspectorOutlet(draft: StudioDraft<LinesDraft>) {
  const existing = outlets.get(draft);
  if (existing) return existing;
  const outlet = signal<HTMLDivElement | null>(null);
  outlets.set(draft, outlet);
  return outlet;
}

export function RoundInspectorOutlet({
  draft,
  fallback,
}: {
  draft: StudioDraft<LinesDraft>;
  fallback: string;
}) {
  const outlet = inspectorOutlet(draft);
  const set = useCallback(
    (host: HTMLDivElement | null) => outlet.set(host),
    [outlet],
  );
  return (
    <>
      <div ref={set} className="studio-round-inspector" />
      <p className="ui-label studio-round-inspector-fallback">{fallback}</p>
    </>
  );
}

export function RoundInspectorPortal({
  draft,
  children,
}: {
  draft: StudioDraft<LinesDraft>;
  children: ReactNode;
}) {
  const host = useStudioValue(inspectorOutlet(draft));
  return host ? createPortal(children, host) : null;
}
