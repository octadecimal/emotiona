import type { ComponentType } from "react";
import { GamesError, isSessionFailure } from "../games/client";
import { createLibraryClient } from "../library/client";
import type { PreviewPersistence } from "./host";
import type { LinesDraft } from "../model/lines-draft";
import {
  ArchivedGame,
  createRevisionClient,
  LegacyGame,
} from "../games/revision-client";
import { RunHistory } from "./run-history";
import type { RunHistoryProps } from "./run-history";
import { SavedHistory } from "./saved-history/history";
import { SavedChooser } from "./saved-history/saved-chooser";
import "./saved-history.css";

export { adoptRevisionParts } from "./saved-history/compare";
export {
  clearSavedDraftStorage,
  dedupeOwnedGames,
} from "./saved-history/helpers";

export function createPreviewPersistence(
  owner: string,
  RunHistoryView: ComponentType<RunHistoryProps> = RunHistory,
): PreviewPersistence<LinesDraft> {
  const client = createRevisionClient(owner);
  const library = createLibraryClient(owner);
  return {
    load: (id, signal) => client.load(id, signal),
    accessDenied: (error) =>
      isSessionFailure(error) ||
      (error instanceof GamesError && error.status === 404),
    archived: (error) => (error instanceof ArchivedGame ? error.game : null),
    noDraft: (error) => error instanceof LegacyGame,
    Chooser: ({
      onOpening,
      open,
      archivedDeepLink,
      onClearArchivedDeepLink,
      onActiveCount,
    }) => (
      <SavedChooser
        owner={owner}
        client={client}
        library={library}
        onOpening={onOpening}
        open={open}
        archivedDeepLink={archivedDeepLink ?? null}
        {...(onActiveCount ? { onActiveCount } : {})}
        {...(onClearArchivedDeepLink ? { onClearArchivedDeepLink } : {})}
      />
    ),
    History: (props) => (
      <SavedHistory
        {...props}
        client={client}
        library={library}
        owner={owner}
        RunHistoryView={RunHistoryView}
      />
    ),
  };
}
