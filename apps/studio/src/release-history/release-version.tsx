import * as Dialog from "@radix-ui/react-dialog";
import { useEffect } from "react";
import { ReleaseList } from "./release-list";
import { runningBuildKind, runningRelease } from "./running-release";

const current = runningRelease?.entries[0];
export const releaseVersion = current
  ? `${runningBuildKind === "preview" ? "Preview " : ""}v${current.version}`
  : null;

export function ReleaseChangelog({
  onCloseAutoFocus,
}: {
  onCloseAutoFocus?: (event: Event) => void;
} = {}) {
  if (!runningRelease) return null;
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content
        className="dialog-card changelog-dialog"
        data-studio-dialog=""
        aria-describedby={undefined}
        {...(onCloseAutoFocus && { onCloseAutoFocus })}
      >
        <div className="changelog-heading">
          <Dialog.Title className="dialog-title">Changelog</Dialog.Title>
          <Dialog.Close asChild>
            <button className="button button-quiet" type="button">
              Close
            </button>
          </Dialog.Close>
        </div>
        <ReleaseList entries={runningRelease.entries} />
      </Dialog.Content>
    </Dialog.Portal>
  );
}

export function ReleaseVersion({
  onOpenChange,
}: { onOpenChange?: (open: boolean) => void } = {}) {
  useEffect(() => () => onOpenChange?.(false), [onOpenChange]);

  if (!releaseVersion) {
    return <span className="release-version">Development</span>;
  }

  return (
    <Dialog.Root {...(onOpenChange ? { onOpenChange } : {})}>
      <Dialog.Trigger asChild>
        <button
          className="button button-quiet release-version"
          type="button"
          aria-label={`${releaseVersion} changelog`}
        >
          {releaseVersion}
        </button>
      </Dialog.Trigger>
      <ReleaseChangelog />
    </Dialog.Root>
  );
}
