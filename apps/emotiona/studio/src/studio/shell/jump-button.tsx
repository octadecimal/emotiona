import { menuKeyClassName } from "@slotbench/ui/menu";
import type { MouseEvent } from "react";
import "./jump-button.css";

export function SearchIcon({ size = 14 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      <circle cx="11" cy="11" r="6" />
      <path d="m15.5 15.5 4.5 4.5" />
    </svg>
  );
}

export function JumpButton({
  phone,
  onClick,
}: {
  phone: boolean;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      className={`studio-jump-trigger${phone ? " is-phone" : ""}`}
      aria-label="Jump to"
      aria-haspopup="dialog"
      aria-keyshortcuts="Control+K Meta+K"
      title="Jump to (Ctrl K)"
      onClick={onClick}
    >
      <SearchIcon size={phone ? 18 : 14} />
      {!phone && (
        <>
          <span>Jump to</span>
          <kbd className={menuKeyClassName()}>Ctrl K</kbd>
        </>
      )}
    </button>
  );
}
