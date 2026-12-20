import { useEffect, useId, useState } from "react";
import { deleteGameAsset, listGameAssets } from "../stage-kit/asset-client";
import type { GameAssetList, StoredGameAsset } from "../stage-kit/asset-client";
import { useStudioSelector, useStudioValue } from "../model/draft";
import type { StudioDraft } from "../model/draft";
import { useStudioSavedGameId } from "../stage-kit/saved-game-id";
import type { LinesDraft } from "../model/lines-draft";
import {
  assetFormatLabels,
  extractDraftAssetIds,
  paletteKeys,
  themePresetLabels,
  themePresets,
} from "../model/theme-kit";
import { paletteLabels } from "../model/theme-kit";
import "../stage-kit/theme-kit.css";

type Draft = StudioDraft<LinesDraft>;

function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Could not finish the artwork request.";
}

function mebibytes(bytes: number) {
  const value = bytes / (1024 * 1024);
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function assetLabel({ mimeType, width, height, assetId }: StoredGameAsset) {
  return `${assetFormatLabels[mimeType]} ${width} × ${height}, ${assetId.slice(0, 8)}`;
}

function AssetStorage({ draft, gameId }: { draft: Draft; gameId: string }) {
  const value = useStudioSelector(draft.revision, (revision) => revision.value);
  const dirty = useStudioValue(draft.dirty);
  const [stored, setStored] = useState<GameAssetList>();
  const [request, setRequest] = useState(0);
  const [deleting, setDeleting] = useState("");
  const [error, setError] = useState("");
  const referenced = extractDraftAssetIds(value);

  // Use is judged against the saved draft, so reload once each save lands.
  // Unsaved edits never hold back or cancel a reload.
  const [wasDirty, setWasDirty] = useState(dirty);
  if (dirty !== wasDirty) {
    setWasDirty(dirty);
    if (!dirty) setRequest((current) => current + 1);
  }
  useEffect(() => {
    const abort = new AbortController();
    listGameAssets(gameId, abort.signal).then(setStored, (cause: unknown) => {
      if (!abort.signal.aborted) setError(errorMessage(cause));
    });
    return () => abort.abort();
  }, [gameId, request]);

  async function remove(asset: StoredGameAsset) {
    setDeleting(asset.assetId);
    setError("");
    try {
      await deleteGameAsset(gameId, asset.assetId);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setDeleting("");
      setRequest((current) => current + 1);
    }
  }

  // The draft in this tab can use artwork that has not been saved yet.
  const unused =
    stored?.assets.filter(
      ({ assetId, inUse }) => !inUse && !referenced.has(assetId),
    ) ?? [];

  return (
    <>
      {stored && (
        <div className="studio-theme-usage">
          <span>
            {stored.gameCount} / {stored.limits.maxGameAssets} assets ·{" "}
            {mebibytes(stored.gameBytes)} /{" "}
            {mebibytes(stored.limits.maxGameAssetBytes)} MiB
          </span>
          <progress
            aria-label="Artwork storage used"
            max={stored.limits.maxGameAssetBytes}
            value={stored.gameBytes}
          />
        </div>
      )}
      {!stored && !error && (
        <p className="studio-symbol-note" role="status">
          Loading artwork storage…
        </p>
      )}
      {error && (
        <>
          <p className="studio-asset-error" role="alert">
            {error}
          </p>
          <button
            type="button"
            className="studio-preview-outline"
            onClick={() => {
              setError("");
              setRequest((current) => current + 1);
            }}
          >
            Refresh artwork storage
          </button>
        </>
      )}
      {stored && unused.length === 0 && (
        <p className="studio-symbol-note">No unused artwork.</p>
      )}
      {unused.length > 0 && (
        <>
          <p className="studio-symbol-note">
            Deleting artwork is permanent. Undo cannot bring the file back.
          </p>
          <ul className="studio-theme-assets" aria-label="Unused artwork">
            {unused.map((asset) => (
              <li key={asset.assetId}>
                <img src={asset.url} alt="" loading="lazy" decoding="async" />
                <small>{assetLabel(asset)}</small>
                <button
                  type="button"
                  className="studio-preview-outline"
                  aria-label={`Delete unused asset ${assetLabel(asset)}`}
                  disabled={deleting !== ""}
                  onClick={() => void remove(asset)}
                >
                  {deleting === asset.assetId
                    ? "Deleting…"
                    : "Delete unused asset"}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

export function ThemeKitInspector({ draft }: { draft: Draft }) {
  const themeKit = useStudioSelector(
    draft.revision,
    ({ value }) => value.themeKit,
  );
  const gameId = useStudioSavedGameId();
  const storageId = useId();
  const kit = themeKit ?? themePresets["studio-slate"];
  return (
    <div className="studio-theme-inspector">
      <h3>{themePresetLabels[kit.presetId]}</h3>
      <dl className="studio-theme-tokens">
        {paletteKeys.map((key) => (
          <div key={key}>
            <dt>{paletteLabels[key]}</dt>
            <dd>
              <span
                className="studio-theme-swatch"
                style={{ background: kit.palette[key] }}
                aria-hidden="true"
              />
              {kit.palette[key]}
            </dd>
          </div>
        ))}
        <div>
          <dt>Symbol frame</dt>
          <dd>{kit.symbolFrame}</dd>
        </div>
        <div>
          <dt>Badge style</dt>
          <dd>{kit.badgeStyle}</dd>
        </div>
        <div>
          <dt>Default artwork fit</dt>
          <dd>{kit.defaultArtworkFit}</dd>
        </div>
      </dl>
      <p className="studio-theme-purity">
        Math purity preserved — visual edits never change mathHash
      </p>
      <section className="studio-preview-line" aria-labelledby={storageId}>
        <h4 id={storageId}>Artwork storage</h4>
        {gameId === undefined ? (
          <p className="studio-symbol-note">Save this game to store artwork.</p>
        ) : (
          <AssetStorage key={gameId} draft={draft} gameId={gameId} />
        )}
      </section>
    </div>
  );
}
