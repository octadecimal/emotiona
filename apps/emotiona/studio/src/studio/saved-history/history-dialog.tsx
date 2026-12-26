import { Button } from "@slotbench/ui/button";
import type { ComponentType, MutableRefObject, ReactNode } from "react";
import { useCallback } from "react";
import { GamesError } from "../../games/client";
import { operationId } from "../../games/revision-client";
import type { LibraryClient } from "../../library/client";
import { LibraryControls } from "../../library/library";
import type { LinesDraft } from "../../model/lines-draft";
import { untilTurnEnds } from "../../model/opening-turn";
import { FieldError } from "@slotbench/ui/field-error";
import { InspectorTabs } from "../../stage-kit/inspector-tabs";
import { TabPanel as SegmentedPanel } from "@slotbench/ui/tabs";
import type { PreviewHistoryProps } from "../host";
import type { RunHistoryProps } from "../run-history";
import { DraftHistorySlot } from "../shell";
import { adopt } from "./compare";
import type { Group } from "./compare";
import { message } from "./helpers";
import type { Client } from "./helpers";
import { RevisionCompare, RevisionList } from "./revisions-panel";
import type { useDraftSaves } from "./use-draft-saves";
import "./history-dialog.css";

type Tab = "steps" | "revisions" | "runs";

interface Retry {
  name: string;
  key: string;
}

/** What the Saved history and Personal library dialogs hold. */
export function HistoryDialogBody({
  view,
  tab,
  setTab,
  runsOpened,
  setRunsOpened,
  setRunsBusy,
  setLibraryBusy,
  onClose,
  saveButton,
  owner,
  client,
  library,
  draft,
  saved,
  name,
  current,
  dirty,
  pending,
  drafts,
  revisionName,
  setRevisionName,
  forkTitle,
  setForkTitle,
  choices,
  setChoices,
  select,
  namedRetry,
  forkRetry,
  onOpening,
  open,
  RunHistoryView,
}: Pick<
  PreviewHistoryProps<LinesDraft>,
  "draft" | "saved" | "name" | "onOpening" | "open"
> & {
  view: "history" | "library";
  tab: Tab;
  setTab: (tab: Tab) => void;
  runsOpened: boolean;
  setRunsOpened: (opened: boolean) => void;
  setRunsBusy: (busy: boolean) => void;
  setLibraryBusy: (busy: boolean) => void;
  onClose: () => void;
  saveButton: ReactNode;
  owner: string;
  client: Client;
  library: LibraryClient;
  current: LinesDraft;
  dirty: boolean;
  pending: boolean;
  drafts: ReturnType<typeof useDraftSaves>;
  revisionName: string;
  setRevisionName: (name: string) => void;
  forkTitle: string;
  setForkTitle: (title: string) => void;
  choices: Group[];
  setChoices: (choices: Group[]) => void;
  select: (revision: string) => void;
  namedRetry: MutableRefObject<Retry | null>;
  forkRetry: MutableRefObject<(Retry & { revision: string }) | null>;
  RunHistoryView: ComponentType<RunHistoryProps>;
}) {
  const {
    revisions,
    setRevisions,
    selected,
    comparison,
    setComparison,
    error,
    setError,
    busy,
    conflict,
    setConflict,
    recoveryMode,
    setRecoveryMode,
    gameId,
    saveRetry,
    doWork,
  } = drafts;
  const showCurrentStep = useCallback((node: HTMLDivElement | null) => {
    node
      ?.querySelector('[aria-current="step"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, []);

  const unsaved = (text: string) => (
    <div className="studio-history-empty">
      <p>{text}</p>
      {saveButton}
    </div>
  );

  const nameBlock =
    recoveryMode === "archived"
      ? "Restore this game to name a revision."
      : conflict
        ? "Resolve the save conflict first."
        : pending
          ? "Apply or discard the pending edit first."
          : dirty
            ? "Save your changes first."
            : "";

  const compareView = comparison && (
    <RevisionCompare
      comparison={comparison}
      current={current}
      choices={choices}
      onChoices={setChoices}
      disabled={pending || busy}
      onAdopt={() => {
        setError("");
        try {
          draft.edit(`Adopt from ${comparison.name}`, (value) =>
            adopt(value, comparison.value, choices),
          );
          setChoices([]);
        } catch (err) {
          setError(message(err));
        }
      }}
    />
  );

  function revisionsPanel() {
    if (recoveryMode === "deleted")
      return <p>This game was deleted elsewhere.</p>;
    if (!gameId || !saved) return unsaved("Save this game to name a revision.");
    const game = gameId;
    const version = saved.version;
    return (
      <div className="studio-history-revisions">
        {comparison?.id === game && compareView}
        <form
          className="studio-history-name"
          onSubmit={(event) => {
            event.preventDefault();
            if (draft.dirty.get() || draft.pending.get()) return;
            void doWork(async () => {
              if (namedRetry.current?.name !== revisionName)
                namedRetry.current = {
                  name: revisionName,
                  key: operationId(),
                };
              select(
                await client
                  .name(game, version, revisionName, namedRetry.current.key)
                  .catch((err: unknown) => {
                    if (
                      err instanceof GamesError &&
                      err.code === "game_revision_conflict"
                    ) {
                      namedRetry.current = null;
                      setConflict(true);
                    }
                    throw err;
                  }),
              );
              namedRetry.current = null;
              setRevisionName("");
              setRevisions(await client.list(game));
            });
          }}
        >
          <label htmlFor="studio-revision-name">Revision name</label>
          <input
            id="studio-revision-name"
            maxLength={80}
            value={revisionName}
            aria-describedby="studio-revision-reason"
            onChange={(event) => setRevisionName(event.target.value)}
          />
          <Button
            type="submit"
            variant="secondary"
            aria-describedby="studio-revision-reason"
            disabled={busy || nameBlock !== "" || !revisionName.trim()}
          >
            Name revision
          </Button>
          <div
            className={
              nameBlock ? "studio-history-reason" : "studio-history-hint"
            }
          >
            <p id="studio-revision-reason">
              {nameBlock || `Names version ${version}, the last saved draft.`}
            </p>
            {nameBlock === "Save your changes first." && saveButton}
          </div>
        </form>
        <RevisionList
          revisions={revisions}
          open={selected}
          onToggle={select}
          busy={busy}
          forkDisabled={busy || dirty || pending}
          forkName={forkTitle}
          onForkName={setForkTitle}
          comparison={comparison?.id === selected ? compareView : null}
          onCompare={(id) =>
            void doWork(async () => {
              setComparison(undefined);
              setChoices([]);
              setComparison(await client.revision(game, id));
            })
          }
          onFork={(active, trigger) =>
            void doWork(() =>
              untilTurnEnds(onOpening(trigger), async (turn) => {
                const name =
                  forkTitle.trim() || `${active.name.slice(0, 74)} copy`;
                if (
                  forkRetry.current?.revision !== active.id ||
                  forkRetry.current.name !== name
                )
                  forkRetry.current = {
                    name,
                    revision: active.id,
                    key: operationId(),
                  };
                const id = await client.copy(
                  game,
                  active.id,
                  name,
                  forkRetry.current.key,
                );
                const copy = await client.load(id, turn);
                if (turn.aborted) return;
                onClose();
                open(copy, turn);
              }),
            )
          }
        />
      </div>
    );
  }

  return view === "library" ? (
    <div className="studio-preview studio-history-body">
      <FieldError>{error}</FieldError>
      <div className="studio-library">
        <LibraryControls
          client={library}
          draft={draft}
          name={name}
          onBusyChange={setLibraryBusy}
          {...(saved &&
            recoveryMode !== "deleted" && {
              sourceGameId: saved.id,
              onSourceGameMissing: () => {
                saveRetry.current = null;
                setConflict(false);
                setRecoveryMode("deleted");
                onClose();
              },
            })}
          onOpening={onOpening}
          open={async (id, turn) => {
            const copy = await client.load(id, turn);
            if (turn.aborted) return;
            draft.finishEdit();
            if (draft.dirty.get() || draft.pending.get())
              throw new Error(
                "Your copy was created. Save your changes, then open the copy.",
              );
            onClose();
            open(copy, turn);
          }}
        />
      </div>
    </div>
  ) : (
    <>
      <InspectorTabs
        ariaLabel="Saved history"
        tabsId="studio-history"
        value={tab}
        onChange={(next) => {
          setTab(next);
          if (next === "runs") setRunsOpened(true);
        }}
        options={[
          { value: "steps", label: "Draft steps" },
          { value: "revisions", label: "Revisions" },
          { value: "runs", label: "Runs" },
        ]}
      />
      <div className="studio-preview studio-history-body">
        <FieldError>{error}</FieldError>
        <SegmentedPanel
          tabsId="studio-history"
          name="steps"
          active={tab === "steps"}
        >
          {tab === "steps" && (
            <div ref={showCurrentStep}>
              <DraftHistorySlot />
            </div>
          )}
        </SegmentedPanel>
        <SegmentedPanel
          tabsId="studio-history"
          name="revisions"
          active={tab === "revisions"}
        >
          {tab === "revisions" && revisionsPanel()}
        </SegmentedPanel>
        <SegmentedPanel
          tabsId="studio-history"
          name="runs"
          active={tab === "runs"}
        >
          {recoveryMode === "deleted" ? (
            <p>This game was deleted elsewhere.</p>
          ) : !gameId ? (
            unsaved("Save this game to see its runs here.")
          ) : (
            runsOpened && (
              <RunHistoryView
                owner={owner}
                draft={current}
                gameId={gameId}
                onBusyChange={setRunsBusy}
              />
            )
          )}
        </SegmentedPanel>
      </div>
    </>
  );
}
