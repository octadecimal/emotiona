import { menuClassName } from "@slotbench/ui/menu";
import { buttonClassName } from "@slotbench/ui/button";
import * as Dialog from "@radix-ui/react-dialog";
import * as Popover from "@radix-ui/react-popover";
import { useEffect } from "react";
import { ReleaseList } from "./release-list";
import { runningBuildKind, runningRelease } from "./running-release";
import "./build-popover.css";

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
            <button
              className={buttonClassName({ className: "button-quiet" })}
              type="button"
            >
              Close
            </button>
          </Dialog.Close>
        </div>
        <ReleaseList entries={runningRelease.entries} />
      </Dialog.Content>
    </Dialog.Portal>
  );
}

function DevelopmentBuild() {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          className={buttonClassName({
            className: "button-quiet release-version release-version-dev",
          })}
          type="button"
        >
          Development
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        {/* Menus that hold this button treat a marked click as inside. */}
        <Popover.Content
          className={menuClassName("release-build-popover")}
          data-studio-dialog=""
          align="end"
          sideOffset={6}
          collisionPadding={12}
          aria-label="Development build"
        >
          <p className="release-build-title">Development build</p>
          <p>
            This copy was built from source, so it has no version number or
            changelog.
          </p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function ReleaseVersion({
  onOpenChange,
}: { onOpenChange?: (open: boolean) => void } = {}) {
  useEffect(() => () => onOpenChange?.(false), [onOpenChange]);

  if (!releaseVersion) return <DevelopmentBuild />;

  return (
    <Dialog.Root {...(onOpenChange ? { onOpenChange } : {})}>
      <Dialog.Trigger asChild>
        <button
          className={buttonClassName({
            className: "button-quiet release-version",
          })}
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
