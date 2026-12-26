import type { ComponentType } from "react";
import { ErrorState } from "@slotbench/ui/error-state";
import { Skeleton } from "@slotbench/ui/skeleton";
import { LazyBoundary } from "./lazy-boundary";
import { onDemand } from "./on-demand";
import {
  GamesError,
  isGameArchivedError,
  isGameNotFoundError,
  isSessionFailure,
} from "../games/client";
import { createLibraryClient } from "../library/client";
import type { PreviewPersistence } from "./host";
import type { LinesDraft } from "../model/lines-draft";
import {
  ArchivedGame,
  createRevisionClient,
  LegacyGame,
  operationId,
} from "../games/revision-client";
import type { RunHistoryProps } from "./run-history";
import { SavedHistory } from "./saved-history/history";
import { SavedChooser } from "./saved-history/saved-chooser";
import "./saved-history.css";

const runHistory = onDemand(
  async () => (await import("./run-history")).RunHistory,
);

/** Run history loads by itself, so its failure leaves the other tabs working. */
export function DefaultRunHistory(props: RunHistoryProps) {
  return (
    <LazyBoundary
      view={runHistory}
      loading={<Skeleton rows={3} label="Loading run history" />}
      failure={(retry) => (
        <ErrorState
          title="Run history couldn’t load. Check your connection, then try again."
          onRetry={() => {
            // The button leaves with the failure; keep focus in the dialog.
            document
              .querySelector<HTMLElement>(".studio-history-dialog")
              ?.focus();
            retry();
          }}
        />
      )}
    >
      {(View) => <View {...props} />}
    </LazyBoundary>
  );
}

export { adoptRevisionParts } from "./saved-history/compare";
export {
  clearSavedDraftStorage,
  dedupeOwnedGames,
} from "./saved-history/helpers";

export function createPreviewPersistence(
  owner: string,
  RunHistoryView: ComponentType<RunHistoryProps> = DefaultRunHistory,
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
    linkRuns: async (gameId, runs, signal) => {
      try {
        return await client.linkRuns(gameId, runs, operationId(), signal);
      } catch (error) {
        if (isGameArchivedError(error)) return "archived";
        if (isGameNotFoundError(error)) return "deleted";
        throw error;
      }
    },
    runDraftIdentity: async (draft) => {
      const { currentRunDraft } = await import("../runs/draft-identity");
      return currentRunDraft(draft);
    },
    Chooser: ({
      onOpening,
      returnToOpen,
      open,
      archivedDeepLink,
      onClearArchivedDeepLink,
      onCounts,
      startBlock,
    }) => (
      <SavedChooser
        owner={owner}
        client={client}
        library={library}
        onOpening={onOpening}
        open={open}
        {...(returnToOpen ? { returnToOpen } : {})}
        archivedDeepLink={archivedDeepLink ?? null}
        {...(onCounts ? { onCounts } : {})}
        startBlock={startBlock}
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
