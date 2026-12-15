import * as Dialog from "@radix-ui/react-dialog";
import { ReleaseList } from "./release-list";
import { runningBuildKind, runningRelease } from "./running-release";

export function ReleaseVersion({
  onOpenChange,
}: { onOpenChange?: (open: boolean) => void } = {}) {
  const current = runningRelease?.entries[0];
  if (!runningRelease || !current) {
    return <span className="release-version">Development</span>;
  }

  const version = `${runningBuildKind === "preview" ? "Preview " : ""}v${current.version}`;
  return (
    <Dialog.Root {...(onOpenChange ? { onOpenChange } : {})}>
      <Dialog.Trigger asChild>
        <button
          className="button button-quiet release-version"
          type="button"
          aria-label={`${version} changelog`}
        >
          {version}
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content
          className="dialog-card changelog-dialog"
          aria-describedby={undefined}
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
    </Dialog.Root>
  );
}
