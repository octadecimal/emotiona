import type { ReactNode } from "react";
import type { Panel, Stage } from "../model/registry";

export function StrokeIcon({
  size = 19,
  className,
  children,
}: {
  size?: number;
  className?: string | undefined;
  children: ReactNode;
}) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function RepeatIcon() {
  return (
    <StrokeIcon size={15}>
      <path d="M3 11a9 9 0 1 1 2 7M3 4v7h7" />
    </StrokeIcon>
  );
}

export function HelpIcon({ className }: { className?: string | undefined }) {
  return (
    <StrokeIcon className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.6 9.4a2.5 2.5 0 1 1 3.4 2.4c-.7.3-1 .8-1 1.5v.4M12 16.8v.4" />
    </StrokeIcon>
  );
}

export function PreferencesIcon({
  size = 19,
  className,
}: {
  size?: number;
  className?: string | undefined;
}) {
  return (
    <StrokeIcon size={size} className={className}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </StrokeIcon>
  );
}

export function LiveTourIcon({
  size = 15,
  className,
}: {
  size?: number;
  className?: string | undefined;
}) {
  return (
    <StrokeIcon size={size} className={className}>
      <path
        d="M5 3.2 19.6 11.4l-6.4 1.6-3.1 6.3Z"
        fill="currentColor"
        stroke="none"
      />
    </StrokeIcon>
  );
}

export function ReturnIcon({ className }: { className?: string | undefined }) {
  return (
    <StrokeIcon className={className}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="M16 17l5-5-5-5M21 12H9" />
    </StrokeIcon>
  );
}

export function UndoIcon({ className }: { className?: string | undefined }) {
  return (
    <StrokeIcon size={17} className={className}>
      <path d="M9 14L4 9l5-5" />
      <path d="M4 9h10a5.5 5.5 0 0 1 0 11h-2" />
    </StrokeIcon>
  );
}

export function RedoIcon({ className }: { className?: string | undefined }) {
  return (
    <StrokeIcon size={17} className={className}>
      <path d="M15 14l5-5-5-5" />
      <path d="M20 9H10a5.5 5.5 0 0 0 0 11h2" />
    </StrokeIcon>
  );
}

export function DraftIcon({ className }: { className?: string | undefined }) {
  return (
    <StrokeIcon size={17} className={className}>
      <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
      <path d="M17 21v-8H7v8M7 3v5h8" />
    </StrokeIcon>
  );
}

export function ChevronDownIcon({
  className,
}: {
  className?: string | undefined;
}) {
  return (
    <StrokeIcon size={13} className={className}>
      <path d="M6 9l6 6 6-6" />
    </StrokeIcon>
  );
}

export function PanelsIcon({ className }: { className?: string | undefined }) {
  return (
    <StrokeIcon className={className}>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M14 4v16M16.5 8h2M16.5 11h2" />
    </StrokeIcon>
  );
}

export function BackIcon({ className }: { className?: string | undefined }) {
  return (
    <StrokeIcon className={className}>
      <path d="M15 5l-7 7 7 7" />
    </StrokeIcon>
  );
}

export function CloseIcon({ className }: { className?: string | undefined }) {
  return (
    <StrokeIcon className={className}>
      <path d="M6 6l12 12M18 6L6 18" />
    </StrokeIcon>
  );
}

export function PlaytestIcon({
  className,
}: {
  className?: string | undefined;
}) {
  return (
    <StrokeIcon size={17} className={className}>
      <path d="M7 5.5v13l11-6.5z" fill="currentColor" stroke="none" />
    </StrokeIcon>
  );
}

export function LayoutWidthIcon({
  className,
}: {
  className?: string | undefined;
}) {
  return (
    <StrokeIcon size={17} className={className}>
      <path d="M3.5 5v14M20.5 5v14M7.5 12h9M10 9.2L7.2 12l2.8 2.8M14 9.2l2.8 2.8-2.8 2.8" />
    </StrokeIcon>
  );
}

export function StageIcon({
  stage,
  className,
}: {
  stage: Stage;
  className?: string | undefined;
}) {
  return (
    <StrokeIcon size={21} className={className}>
      {stage === "game" && (
        <>
          <rect x="3" y="4" width="18" height="16" rx="2.5" />
          <path d="M9 4v16M15 4v16" />
        </>
      )}
      {stage === "targets" && (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <circle cx="12" cy="12" r="4.5" />
          <circle cx="12" cy="12" r="1" fill="currentColor" />
        </>
      )}
      {stage === "optimize" && (
        <>
          <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
          <circle cx="15" cy="7" r="2" />
          <circle cx="9" cy="17" r="2" />
        </>
      )}
      {stage === "generate" && (
        <>
          <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" />
          <path d="M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" />
        </>
      )}
      {stage === "analyze" && <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />}
      {stage === "export" && (
        <>
          <path d="M12 4v11M7.5 10.5L12 15l4.5-4.5" />
          <path d="M4 16v2.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V16" />
        </>
      )}
    </StrokeIcon>
  );
}

export function PanelIcon({
  panel,
  className,
}: {
  panel: Panel;
  className?: string | undefined;
}) {
  return (
    <StrokeIcon size={20} className={className}>
      {panel === "inspector" && (
        <>
          <circle cx="11" cy="11" r="6" />
          <path d="M20 20l-4.5-4.5" />
        </>
      )}
      {panel === "preview" && <path d="M8 5v14l11-7z" />}
      {panel === "math" && <path d="M18 5H7l6 7-6 7h11" />}
      {panel === "issues" && (
        <>
          <path d="M12 3l10 18H2z" />
          <path d="M12 10v5M12 18v.5" />
        </>
      )}
      {panel === "jobs" && (
        <>
          <circle cx="12" cy="12" r="8" />
          <path d="M12 7v5l3 2" />
        </>
      )}
    </StrokeIcon>
  );
}
