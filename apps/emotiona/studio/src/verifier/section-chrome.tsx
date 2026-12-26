import { IconButton } from "@slotbench/ui/button";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { PhoneSheet } from "./phone-sheet";
import { ChevronRightIcon, CloseIcon } from "./verifier-icons";

export const SectionChrome = createContext<{
  readonly isPhone: boolean;
  readonly inspector: HTMLElement | null;
  readonly dock: HTMLElement | null;
  readonly openInspector: () => void;
  readonly closeInspector: () => void;
} | null>(null);

export function useSectionChrome() {
  return useContext(SectionChrome);
}

/** Phone details return focus to the row that opened them. */
export function useSectionSheet<T extends string>() {
  const [view, setView] = useState<T | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const open = (next: T, button: HTMLButtonElement) => {
    trigger.current = button;
    setView(next);
  };
  const close = useCallback(() => {
    setView(null);
  }, []);
  useEffect(() => {
    if (view !== null || trigger.current === null) return;
    const button = trigger.current;
    trigger.current = null;
    if (document.activeElement === document.body) button.focus();
  }, [view]);
  return { view, open, close };
}

export function SectionSheet({
  label,
  onClose,
  children,
}: {
  readonly label: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  return (
    <PhoneSheet label={label} onClose={onClose} open>
      {(ref) => (
        <>
          <IconButton
            ref={ref}
            type="button"
            className="verifier-sheet-close"
            label="Close details"

            onClick={onClose}
          >
            <CloseIcon />
          </IconButton>
          <div className="verifier-insp-body verifier-detail-sheet">
            {children}
          </div>
        </>
      )}
    </PhoneSheet>
  );
}

export function SectionInspector<T extends string>({
  tabs,
  active,
  onChange,
  children,
}: {
  readonly tabs: readonly T[];
  readonly active: T;
  readonly onChange: (tab: T) => void;
  readonly children: ReactNode;
}) {
  const chrome = useSectionChrome();
  const id = useId();
  if (!chrome?.inspector) return null;
  return createPortal(
    <>
      <div className="verifier-insp-tabs">
        <div
          className="verifier-insp-tablist"
          role="tablist"
          aria-label="Inspector views"
        >
          {tabs.map((tab, index) => (
            <button
              key={tab}
              id={id + index}
              role="tab"
              aria-selected={active === tab}
              aria-controls={id}
              className={
                "verifier-insp-tab" + (active === tab ? " is-active" : "")
              }
              type="button"
              onClick={() => onChange(tab)}
            >
              {tab}
            </button>
          ))}
        </div>
        <IconButton
          type="button"
          className="verifier-insp-close"
          label="Hide panel"

          onClick={chrome.closeInspector}
        >
          <CloseIcon />
        </IconButton>
      </div>
      <div
        id={id}
        role="tabpanel"
        aria-labelledby={id + tabs.indexOf(active)}
        className="verifier-insp-body"
      >
        {children}
      </div>
    </>,
    chrome.inspector,
  );
}

export function Fact({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="verifier-insp-fact-row">
      <dt className="ui-label">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function DetailRow({
  title,
  subtitle,
  icon,
  onClick,
}: {
  readonly title: string;
  readonly subtitle: string;
  readonly icon?: ReactNode;
  readonly onClick: (button: HTMLButtonElement) => void;
}) {
  return (
    <button
      type="button"
      className="verifier-detail-row"
      onClick={(event) => onClick(event.currentTarget)}
    >
      {icon && <span className="ui-tile verifier-detail-icon">{icon}</span>}
      <span className="verifier-detail-label">
        <strong>{title}</strong>
        <span className="ui-label">{subtitle}</span>
      </span>
      <ChevronRightIcon className="verifier-row-chevron" />
    </button>
  );
}
