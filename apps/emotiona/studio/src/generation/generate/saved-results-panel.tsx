import { panelClassName, PanelBody, PanelHeader } from "@slotbench/ui/panel";
import { Button } from "@slotbench/ui/button";
import { Chip } from "@slotbench/ui/chip";
import { useEffect, useMemo, useRef, useState } from "react";
import { isUnseen } from "../../stage-kit/dismissal";
import { reportUnseenKeep } from "../../stage-kit/report-keep";
import { emitTourEvent } from "../../stage-kit/signals";
import { useStudioSavedGameId } from "../../stage-kit/saved-game-id";
import { generationMessage, missingGeneration } from "../../runs/client";
import type { HistoryRun } from "../../runs/history";
import { readRunDraft } from "../../runs/draft-identity";
import type { RunMatch } from "../../runs/draft-notice";
import { formatRunLabels, type RunLabelMetadata } from "../../runs/run-label";
import {
  createRunClock,
  keepable,
  RunExpiryTerm,
  RunKeep,
  useExpiryRefresh,
} from "../../runs/run-keep";
import {
  useGenerationSelection,
  verifyGenerationArtifacts,
  type SavedGenerationRun,
} from "../../runs/selection";

interface DisplayRunRow {
  readonly id: string;
  readonly savedRun: SavedGenerationRun | null;
  readonly historyRun: HistoryRun | null;
  readonly meta: RunLabelMetadata;
  readonly selectable: boolean;
  readonly badge: {
    readonly label: string;
    readonly tone: "good" | "attention" | "neutral";
  } | null;
}

function rowBadge(
  historyRun: HistoryRun | null,
  savedGameId: string | undefined,
  match: RunMatch | undefined,
): DisplayRunRow["badge"] {
  if (historyRun) {
    if (!historyRun.available) {
      return { label: "Expired", tone: "neutral" };
    }
    if (historyRun.state === "failed") {
      return { label: "Shortfall", tone: "attention" };
    }
    if (historyRun.state !== "succeeded") {
      return {
        label:
          historyRun.state.charAt(0).toUpperCase() + historyRun.state.slice(1),
        tone: "neutral",
      };
    }
    if (savedGameId) {
      if (historyRun.associatedGameId === savedGameId) {
        if (match === "matches")
          return { label: "Matching result", tone: "good" };
        return {
          label: match === "changed" ? "Earlier version" : "This game",
          tone: "neutral",
        };
      }
      if (historyRun.associatedGameId !== null) {
        return { label: "Other game", tone: "neutral" };
      }
      return { label: "Account run", tone: "neutral" };
    }
  }
  return null;
}

const noRuns: readonly HistoryRun[] = [];

export function SavedResultsPanel({
  onSelected,
  shown,
}: {
  refinedId?: string | undefined;
  /** The run Generate shows, compared with the draft. */
  shown?: { readonly id: string; readonly match: RunMatch } | undefined;
  onSelected?: ((run: SavedGenerationRun) => void) | undefined;
}) {
  const selection = useGenerationSelection();
  const savedGameId = useStudioSavedGameId();
  // A hidden or closed panel has no line to report a failed Keep in.
  const panel = useRef<HTMLElement>(null);
  const [issue, setIssue] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const refreshHistory = selection?.refreshHistory;
  useEffect(() => {
    if (selection?.storage !== "memory") refreshHistory?.();
  }, [refreshHistory, selection?.storage]);

  const [clock] = useState(createRunClock);
  const clockOffset = selection?.clockOffset ?? null;
  useExpiryRefresh(selection?.historyRuns ?? noRuns, clockOffset, () =>
    refreshHistory?.(),
  );

  const activeId = selection?.current?.id ?? null;
  const shownId = shown?.id;
  const shownMatch = shown?.match;
  const recoveryStatus = selection?.recoveryStatus ?? "idle";

  const rows = useMemo<readonly DisplayRunRow[]>(() => {
    const byId = new Map<
      string,
      { savedRun: SavedGenerationRun | null; historyRun: HistoryRun | null }
    >();
    for (const run of selection?.saved ?? []) {
      byId.set(run.id, { savedRun: run, historyRun: null });
    }
    for (const hRun of selection?.historyRuns ?? []) {
      const existing = byId.get(hRun.id);
      const fromHistory: SavedGenerationRun | null = existing?.savedRun
        ? {
            ...existing.savedRun,
            createdAt: existing.savedRun.createdAt ?? hRun.createdAt,
            seedBudget: existing.savedRun.seedBudget ?? hRun.seeds,
          }
        : hRun.available && hRun.input && hRun.result
          ? {
              id: hRun.id,
              inputDigest: hRun.input,
              resultDigest: hRun.result,
              createdAt: hRun.createdAt,
              seedBudget: hRun.seeds,
            }
          : null;
      byId.set(hRun.id, { savedRun: fromHistory, historyRun: hRun });
    }

    const list = Array.from(byId.entries()).map(([id, entry]) => {
      const { savedRun, historyRun } = entry;
      const retained =
        id === activeId && selection?.report
          ? selection.report.retained
          : savedRun?.retained;
      const meta: RunLabelMetadata = {
        id,
        createdAt: historyRun?.createdAt ?? savedRun?.createdAt,
        seedBudget: historyRun?.seeds ?? savedRun?.seedBudget,
        retained,
        state: historyRun?.state,
        available: historyRun?.available,
      };
      const selectable = Boolean(
        savedRun && (historyRun === null || historyRun.available),
      );
      return {
        id,
        savedRun,
        historyRun,
        meta,
        selectable,
        badge: rowBadge(
          historyRun,
          savedGameId,
          id === shownId ? shownMatch : undefined,
        ),
      };
    });

    list.sort((a, b) => {
      const aThisGame =
        savedGameId && a.historyRun?.associatedGameId === savedGameId ? 1 : 0;
      const bThisGame =
        savedGameId && b.historyRun?.associatedGameId === savedGameId ? 1 : 0;
      if (aThisGame !== bThisGame) return bThisGame - aThisGame;
      const aTime = a.meta.createdAt ?? 0;
      const bTime = b.meta.createdAt ?? 0;
      return bTime - aTime;
    });

    return list;
  }, [
    activeId,
    shownId,
    shownMatch,
    savedGameId,
    selection?.historyRuns,
    selection?.report,
    selection?.saved,
  ]);

  const labels = useMemo(
    () => formatRunLabels(rows.map((row) => row.meta)),
    [rows],
  );

  async function selectRow(row: DisplayRunRow) {
    if (!selection || !row.savedRun || !row.selectable) return;
    request.current?.abort();
    const next = new AbortController();
    request.current = next;
    setIssue("");
    setPending(row.id);
    try {
      const verified = await verifyGenerationArtifacts(
        row.savedRun,
        selection.owner,
        next.signal,
      );
      if (next.signal.aborted) return;
      const frozen = readRunDraft(verified.input.data);
      selection.select(row.savedRun, verified.report, { frozen });
      onSelected?.(row.savedRun);
      emitTourEvent({ type: "generate:saved-select", runId: row.id });
    } catch (error) {
      if (!next.signal.aborted) {
        setIssue(
          missingGeneration(error)
            ? "This saved result has expired or is unavailable."
            : generationMessage(error),
        );
      }
    } finally {
      if (!next.signal.aborted) setPending(null);
    }
  }

  return (
    <section
      ref={panel}
      className={panelClassName({ className: "generation-saved-panel" })}
      data-tour="generate-saved-results"
      aria-label="Saved results"
    >
      <PanelHeader>
        <h2 className="ui-heading">Saved results</h2>
      </PanelHeader>
      <PanelBody className="generation-saved-panel-body">
        <p className="ui-label generation-saved-note">
          Results expire 24 hours after a search ends unless you keep them. Kept
          results still count toward your storage.
        </p>
        {recoveryStatus === "checking" && (
          <p role="status" className="generation-rail-note">
            Checking saved results for this game…
          </p>
        )}
        {recoveryStatus === "none" && !activeId && (
          <p role="status" className="generation-rail-empty">
            No matching saved result for this draft yet. Start a search or
            inspect an available run below.
          </p>
        )}
        {recoveryStatus === "error" && (
          <div className="generation-saved-retry" role="alert">
            <span>Could not check saved results for this game.</span>
            {selection?.retryRecovery && (
              <Button
                type="button"
                variant="secondary"
                onClick={selection.retryRecovery}
              >
                Retry
              </Button>
            )}
          </div>
        )}
        {rows.length > 0 ? (
          <ul className="generation-saved generation-saved-rows" role="list">
            {rows.map((row) => {
              const isSelected = row.id === activeId;
              const isPending = pending === row.id;
              const label =
                labels.get(row.id) ?? `Result ${row.id.slice(0, 8)}`;
              return (
                <li
                  key={row.id}
                  data-run-id={row.id}
                  className={`generation-saved-row${isSelected ? " is-selected" : ""}`}
                >
                  <button
                    type="button"
                    className="generation-saved-row-btn"
                    aria-pressed={isSelected}
                    disabled={!row.selectable || isPending}
                    onClick={() => void selectRow(row)}
                  >
                    <span className="generation-saved-row-label">
                      {isPending ? `Opening ${label}…` : label}
                    </span>
                    {row.badge && (
                      <Chip
                        variant={
                          row.badge.tone === "good" ||
                          row.badge.tone === "attention"
                            ? row.badge.tone
                            : "neutral"
                        }
                      >
                        {row.badge.label}
                      </Chip>
                    )}
                  </button>
                  <RunKeep
                    run={row.historyRun}
                    label={label}
                    clock={clock}
                    clockOffset={clockOffset}
                    keep={
                      selection?.keepRun &&
                      reportUnseenKeep(selection.keepRun, () =>
                        isUnseen(panel.current),
                      )
                    }
                    onGone={() => refreshHistory?.()}
                    load={selection?.historyLoad}
                  />
                  <details className="generation-saved-row-details">
                    <summary>Details</summary>
                    <dl className="generation-saved-meta">
                      <div>
                        <dt>Run ID</dt>
                        <dd>
                          <code>{row.id}</code>
                        </dd>
                      </div>
                      {keepable(row.historyRun) &&
                        row.historyRun.expires !== null && (
                          <div>
                            <RunExpiryTerm
                              run={{
                                ...row.historyRun,
                                expires: row.historyRun.expires,
                              }}
                              clock={clock}
                              clockOffset={clockOffset}
                            />
                          </div>
                        )}
                      {row.savedRun && (
                        <div>
                          <dt>Result digest</dt>
                          <dd>
                            <code>
                              {row.savedRun.resultDigest.slice(0, 16)}…
                            </code>
                          </dd>
                        </div>
                      )}
                    </dl>
                  </details>
                </li>
              );
            })}
          </ul>
        ) : (
          recoveryStatus !== "checking" && (
            <p className="generation-rail-empty">
              Completed and short searches with results appear here.
            </p>
          )
        )}
        {issue && (
          <p role="alert" className="generation-rail-alert">
            {issue}
          </p>
        )}
      </PanelBody>
    </section>
  );
}
