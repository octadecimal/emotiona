import * as Popover from "@radix-ui/react-popover";
import {
  createContext,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";

/**
 * What the shell tells everything that opens over a draft. Dialogs and menus
 * render outside the draft, so hiding the draft doesn't hide them.
 */
export const DraftLayers = createContext<{
  /** Changes when Studio, not the person, closes what is open, as Back does. */
  readonly dismissals: number;
  /** Home, a tour or an account page is on screen instead of the draft. */
  readonly covered: boolean;
}>({ dismissals: 0, covered: false });

/**
 * Whether a dialog or menu shows, given whether its owner wants it open. Calls
 * `close` when Back or Forward moves on, so it doesn't open again later.
 */
export function useDismissable(open: boolean, close: () => void): boolean {
  const { dismissals, covered } = use(DraftLayers);
  const [seen, setSeen] = useState(dismissals);
  const dismissed = seen !== dismissals;
  const onDismiss = useEffectEvent(() => {
    if (open) close();
  });
  useLayoutEffect(() => {
    if (!dismissed) return;
    setSeen(dismissals);
    onDismiss();
  }, [dismissals, dismissed]);
  return open && !dismissed && !covered;
}

/** Tells a request's handler whether its surface has closed since. */
export function useClosed(): () => boolean {
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);
  return () => closed.current;
}

/** Whether a view has gone, or is hidden behind another. */
export function isUnseen(node: Element | null): boolean {
  return !node?.isConnected || node.closest("[hidden], [inert]") !== null;
}

/** A popover over a draft that keeps its own open state. */
export function DraftPopover({ children }: { readonly children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root
      open={useDismissable(open, () => setOpen(false))}
      onOpenChange={setOpen}
    >
      {children}
    </Popover.Root>
  );
}
