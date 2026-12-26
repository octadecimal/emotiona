import { Button } from "@slotbench/ui/button";
import type { StudioDocument } from "mechanaria-studio-editing/document";
import { Banner } from "mechanaria-studio-parts/inspector";
import { useReadable } from "mechanaria-studio-parts/use-readable";

export function FileNotice({
  file,
  onLoaded,
}: {
  readonly file: StudioDocument;
  readonly onLoaded: () => void;
}) {
  const { file: state, message, reloading } = useReadable(file);
  if (!reloading && state !== "changed-on-disk" && state !== "failed")
    return null;

  async function reload(button: HTMLButtonElement) {
    await file.reload();
    if (
      file.read().file === "saved" &&
      (document.activeElement === button ||
        document.activeElement === document.body)
    ) {
      onLoaded();
    }
  }

  return (
    <Banner icon="warn" className="studio-file-notice">
      <span className="studio-file-message">
        <span role="alert">
          {reloading
            ? "Loading the file. Save is available when loading finishes."
            : (message ??
              (state === "changed-on-disk"
                ? "The file changed on disk."
                : "The studio could not save the file."))}
        </span>
        {!reloading && (
          <span>
            Your changes are still here. Loading the file again discards them.
          </span>
        )}
      </span>
      <Button
        type="button"
        size="small"
        variant="secondary"
        aria-disabled={reloading}
        onClick={(event) => {
          if (!reloading) void reload(event.currentTarget);
        }}
      >
        {reloading ? "Loading" : "Load again"}
      </Button>
    </Banner>
  );
}
