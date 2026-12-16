import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { reportUnauthenticated } from "../auth/client";
import { GamesError, isSessionFailure } from "../games/client";
import { errorText } from "../games/game-views";
import { operationId } from "../studio-preview/revision-client";
import { studioDraftUrl } from "../studio-preview/entry";
import { createLegacyConversionClient } from "./saved-conversion";

type Preview = Awaited<
  ReturnType<ReturnType<typeof createLegacyConversionClient>["preview"]>
>;

function conversionError(error: unknown) {
  if (error instanceof GamesError) {
    if (error.code === "game_not_found")
      return "The original is no longer accessible. Close this preview and reopen the game from an account that has access.";
    if (error.code === "game_revision_conflict")
      return "The original changed. Close this preview and review the latest saved configuration before copying.";
  }
  return errorText(error);
}

export function ConversionDialog({
  viewer,
  gameId,
  runId,
  prepareSource,
  onClose,
  trigger,
}: {
  viewer: string;
  gameId: string;
  runId: string | null;
  prepareSource?: () => Promise<boolean>;
  onClose: () => void;
  trigger: HTMLButtonElement;
}) {
  const client = useMemo(() => createLegacyConversionClient(viewer), [viewer]);
  const [preview, setPreview] = useState<Preview>();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController>(null);
  const retryId = useRef<string>(null);

  useLayoutEffect(() => () => pending.current?.abort(), []);

  useEffect(() => {
    const abort = new AbortController();
    async function read() {
      if (prepareSource && !(await prepareSource()))
        throw new Error(
          "Finish saving the original, then reopen this preview.",
        );
      abort.signal.throwIfAborted();
      return client.preview(gameId, runId, abort.signal);
    }
    void read().then(
      (value) => {
        if (!abort.signal.aborted) setPreview(value);
      },
      (error: unknown) => {
        if (abort.signal.aborted) return;
        setError(conversionError(error));
        if (isSessionFailure(error)) reportUnauthenticated();
      },
    );
    return () => abort.abort();
  }, [client, gameId, runId, prepareSource]);

  async function copy() {
    if (!preview || !confirmed || pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError("");
    retryId.current ??= operationId();
    try {
      const id = await client.copy(
        preview.source,
        preview.title,
        preview.draft,
        retryId.current,
        request.signal,
      );
      if (!request.signal.aborted) window.location.assign(studioDraftUrl(id));
    } catch (error) {
      if (request.signal.aborted) return;
      setError(conversionError(error));
      setBusy(false);
      pending.current = null;
      if (isSessionFailure(error)) reportUnauthenticated();
    }
  }

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => !open && !pending.current && onClose()}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content
          className="dialog-card"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.focus();
          }}
        >
          <Dialog.Title className="dialog-title">
            Preview Lines copy
          </Dialog.Title>
          <Dialog.Description className="dialog-description">
            Review the{" "}
            {runId
              ? "saved result’s configuration"
              : "applied settings of the saved draft"}
            . The copy opens as a new private draft.
          </Dialog.Description>
          {!preview && !error && <p role="status">Reading the original…</p>}
          {preview && (
            <>
              <p>
                <strong>{preview.title}</strong>
              </p>
              <p>
                {preview.format} · 5×3 · {preview.draft.lines.length}{" "}
                left-paying paths
              </p>
              <p>{preview.sourceLabel}</p>
              <ul>
                {preview.gaps.map((gap) => (
                  <li key={gap}>{gap}</li>
                ))}
              </ul>
              <p>
                Original targets · {preview.rtp}% RTP · {preview.hit}% hits ·{" "}
                {preview.poolSize} pool entries
              </p>
              <ul aria-label="Converted awards">
                {preview.draft.awards.map(({ symbolId, count, multiplier }) => (
                  <li key={`${symbolId}:${count}`}>
                    {preview.draft.symbols.find(({ id }) => id === symbolId)
                      ?.name ?? symbolId}
                    {" · "}
                    {count} matches · {multiplier}× total wager
                  </li>
                ))}
              </ul>
              <label>
                <input
                  type="checkbox"
                  checked={confirmed}
                  disabled={busy}
                  onChange={(event) => setConfirmed(event.target.checked)}
                />{" "}
                Convert amounts from one stake per payline to a share of the
                total wager.
              </label>
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="dialog-actions">
            <Dialog.Close className="button button-secondary" disabled={busy}>
              Close
            </Dialog.Close>
            {preview && (
              <button
                type="button"
                className="button button-primary"
                disabled={!confirmed || busy}
                onClick={() => void copy()}
              >
                {busy ? "Creating copy…" : "Create private Lines copy"}
              </button>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
