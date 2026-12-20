interface IconProps {
  readonly size?: 14 | 18 | 28 | undefined;
  readonly className?: string | undefined;
}

function StrokeIcon({
  size = 14,
  className,
  children,
}: IconProps & { readonly children: React.ReactNode }) {
  return (
    <svg
      className={className ? `verifier-ic ${className}` : "verifier-ic"}
      width={size}
      height={size}
      viewBox="0 0 24 24"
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

export function UploadIcon({ size = 14, className }: IconProps) {
  return (
    <StrokeIcon size={size} className={className}>
      <path d="M12 16V5M7 9l5-5 5 5M5 20h14" />
    </StrokeIcon>
  );
}

export function CopyIcon({ size = 14, className }: IconProps) {
  return (
    <StrokeIcon size={size} className={className}>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
    </StrokeIcon>
  );
}

export function OfflineIcon({ size = 14, className }: IconProps) {
  return (
    <StrokeIcon size={size} className={className}>
      <path d="M4 9a12 12 0 0 1 16 0M7 13a7 7 0 0 1 10 0M12 18h.01M4 4l16 16" />
    </StrokeIcon>
  );
}

export function CheckIcon({ size = 14, className }: IconProps) {
  return (
    <StrokeIcon size={size} className={className}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </StrokeIcon>
  );
}

export function CloseIcon({ size = 14, className }: IconProps) {
  return (
    <StrokeIcon size={size} className={className}>
      <path d="M6 6l12 12M18 6L6 18" />
    </StrokeIcon>
  );
}

export function ChevronRightIcon({ size = 14, className }: IconProps) {
  return (
    <StrokeIcon size={size} className={className}>
      <path d="M9 6l6 6-6 6" />
    </StrokeIcon>
  );
}

export function PanelIcon({ size = 14, className }: IconProps) {
  return (
    <StrokeIcon size={size} className={className}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </StrokeIcon>
  );
}

export function PlayIcon({ size = 14, className }: IconProps) {
  return (
    <svg
      className={className ? `verifier-ic ${className}` : "verifier-ic"}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M8 5l11 7-11 7z" />
    </svg>
  );
}

export function SampleGlyph({ kind }: { readonly kind: "bell" | "star" }) {
  if (kind === "bell") {
    return (
      <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
        <circle fill="var(--color-symbol-bell-base)" cx="24" cy="39" r="6" />
        <path
          fill="var(--color-symbol-bell)"
          d="M6 36Q12 30 12 18Q12 9 21 8V4H27V8Q36 9 36 18Q36 30 42 36Z"
        />
        <path
          d="M17 24Q17 13 22 13"
          stroke="var(--color-symbol-bell-glint)"
          strokeWidth="4"
          fill="none"
        />
      </svg>
    );
  }
  return (
    <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="var(--color-symbol-star)"
        d="M24 2L31 16L47 19L35 30L38 46L24 38L10 46L13 30L1 19L17 16Z"
      />
      <path fill="var(--color-symbol-star-glint)" d="M24 2V25L1 19L17 16Z" />
    </svg>
  );
}

export function FileIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM14 3v5h5" />
    </StrokeIcon>
  );
}

export function ImageIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <rect x="4" y="5" width="16" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.5" />
      <path d="M4 16l5-4 4 3 3-2 4 3" />
    </StrokeIcon>
  );
}

export function PreviousIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M15 6l-6 6 6 6" />
    </StrokeIcon>
  );
}

export function RestartIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M5 12a7 7 0 1 0 2.2-5.1L5 9M5 4v5h5" />
    </StrokeIcon>
  );
}

export function StepBackIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M17 6l-8 6 8 6zM6 6v12" />
    </StrokeIcon>
  );
}

export function StepForwardIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M7 6l8 6-8 6zM18 6v12" />
    </StrokeIcon>
  );
}

export function PauseIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M8 5v14M16 5v14" />
    </StrokeIcon>
  );
}

export function ToolsIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M4 7h16M4 12h16M4 17h10" />
    </StrokeIcon>
  );
}
