import { Button } from "@slotbench/ui/button";
import type { StudioDocument } from "mechanaria-studio-editing/document";
import { Banner } from "mechanaria-studio-parts/inspector";
import { useReadable } from "mechanaria-studio-parts/use-readable";
import { useState } from "react";

export function FileNotice({
  file,
  onLoaded,
}: {
  readonly file: StudioDocument;
  readonly onLoaded: () => void;
}) {
  const { file: state, message } = useReadable(file);
  const [reloading, setReloading] = useState(false);
  if (state !== "changed-on-disk" && state !== "failed") return null;

  async function reload(button: HTMLButtonElement) {
    setReloading(true);
    try {
      await file.reload();
      if (
        file.read().file === "saved" &&
        (document.activeElement === button ||
          document.activeElement === document.body)
      ) {
        onLoaded();
      }
    } finally {
      setReloading(false);
    }
  }

  return (
    <Banner className="studio-file-notice">
      <span role="alert">
        {message ??
          (state === "changed-on-disk"
            ? "The file changed on disk."
            : "The studio could not save the file.")}
      </span>
      <span>Loading it again discards unsaved changes.</span>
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
