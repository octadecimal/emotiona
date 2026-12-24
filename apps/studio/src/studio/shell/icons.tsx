import type { ReactNode } from "react";
import type { Stage } from "../../model/registry";

function ShellIcon({
  size = 18,
  filled = false,
  className,
  children,
}: {
  size?: number;
  filled?: boolean;
  className?: string | undefined;
  children: ReactNode;
}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke={filled ? "none" : "currentColor"}
      strokeWidth={filled ? undefined : "1.8"}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function ShellCheckIcon({
  size = 14,
  className,
}: {
  size?: number;
  className?: string | undefined;
}) {
  return (
    <ShellIcon size={size} className={className}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </ShellIcon>
  );
}

export function ShellLockIcon({
  size = 14,
  className,
}: {
  size?: number;
  className?: string | undefined;
}) {
  return (
    <ShellIcon size={size} className={className}>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </ShellIcon>
  );
}

export function ShellPlayIcon({
  size = 14,
  className,
}: {
  size?: number;
  className?: string | undefined;
}) {
  return (
    <ShellIcon size={size} filled className={className}>
      <path d="M8 5l11 7-11 7z" />
    </ShellIcon>
  );
}

export function ShellUndoIcon({
  size = 18,
  className,
}: {
  size?: number;
  className?: string | undefined;
}) {
  return (
    <ShellIcon size={size} className={className}>
      <path d="M8 6L4 10l4 4M4 10h10a5 5 0 0 1 0 10h-4" />
    </ShellIcon>
  );
}

export function ShellRedoIcon({
  size = 18,
  className,
}: {
  size?: number;
  className?: string | undefined;
}) {
  return (
    <ShellIcon size={size} className={className}>
      <path d="M16 6l4 4-4 4M20 10H10a5 5 0 0 0 0 10h4" />
    </ShellIcon>
  );
}

export function ShellHelpIcon({
  size = 18,
  className,
}: {
  size?: number;
  className?: string | undefined;
}) {
  return (
    <ShellIcon size={size} className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.6 9.4a2.5 2.5 0 1 1 3.4 2.4c-.7.3-1 .8-1 1.5v.4M12 16.8v.4" />
    </ShellIcon>
  );
}

export function ShellDownIcon({
  size = 14,
  className,
}: {
  size?: number;
  className?: string | undefined;
}) {
  return (
    <ShellIcon size={size} className={className}>
      <path d="M6 9l6 6 6-6" />
    </ShellIcon>
  );
}

export function ShellRightIcon({
  size = 14,
  className,
}: {
  size?: number;
  className?: string | undefined;
}) {
  return (
    <ShellIcon size={size} className={className}>
      <path d="M9 6l6 6-6 6" />
    </ShellIcon>
  );
}

export function ShellMoreIcon({
  size = 18,
  className,
}: {
  size?: number;
  className?: string | undefined;
}) {
  return (
    <ShellIcon size={size} className={className}>
      <circle cx="5" cy="12" r="1.3" />
      <circle cx="12" cy="12" r="1.3" />
      <circle cx="19" cy="12" r="1.3" />
    </ShellIcon>
  );
}

export function ShellPanelIcon({
  size = 14,
  className,
}: {
  size?: number;
  className?: string | undefined;
}) {
  return (
    <ShellIcon size={size} className={className}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </ShellIcon>
  );
}

export function ShellShareIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 15V4m-4 4 4-4 4 4M6 12v7h12v-7" />
    </svg>
  );
}

export function ShellHistoryIcon({
  size = 18,
  className,
}: {
  size?: number;
  className?: string | undefined;
}) {
  return (
    <ShellIcon size={size} className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </ShellIcon>
  );
}

export function ShellToolsIcon({
  size = 18,
  className,
}: {
  size?: number;
  className?: string | undefined;
}) {
  return (
    <ShellIcon size={size} className={className}>
      <path d="M4 7h16M4 12h16M4 17h10" />
    </ShellIcon>
  );
}

export function ShellStageIcon({
  stage,
  size = 18,
  className,
}: {
  stage: Stage;
  size?: number;
  className?: string | undefined;
}) {
  return (
    <ShellIcon size={size} className={className}>
      {stage === "game" && (
        <>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M9 4v16M15 4v16" />
        </>
      )}
      {stage === "targets" && (
        <>
          <circle cx="12" cy="12" r="9" />
          <circle cx="12" cy="12" r="5" />
          <circle cx="12" cy="12" r="1" />
        </>
      )}
      {stage === "optimize" && (
        <>
          <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
          <circle cx="16" cy="7" r="2" />
          <circle cx="8" cy="17" r="2" />
        </>
      )}
      {stage === "generate" && (
        <path d="M11 3l1.9 5.6L18.5 10.5l-5.6 1.9L11 18l-1.9-5.6L3.5 10.5l5.6-1.9zM19 15v5M16.5 17.5h5" />
      )}
      {stage === "analyze" && <path d="M4 20h16M7 20v-6M12 20V6M17 20v-9" />}
      {stage === "export" && <path d="M12 4v11M7 11l5 5 5-5M5 20h14" />}
    </ShellIcon>
  );
}

export function ShellArrowIcon() {
  return (
    <ShellIcon size={14}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </ShellIcon>
  );
}
