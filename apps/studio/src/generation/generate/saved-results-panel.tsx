import { useEffect, useMemo, useRef, useState } from "react";
import { emitTourEvent } from "../../stage-kit/signals";
import { useStudioSavedGameId } from "../../stage-kit/saved-game-id";
import { generationMessage, missingGeneration } from "../../runs/client";
import type { HistoryRun } from "../../runs/history";
import { readRunDraft } from "../../runs/draft-identity";
import { formatRunLabels, type RunLabelMetadata } from "../../runs/run-label";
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
  isSelected: boolean,
  linkedMatch: boolean,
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
        return {
          label: isSelected && linkedMatch ? "Matching result" : "This game",
          tone: isSelected && linkedMatch ? "good" : "neutral",
        };
      }
      if (historyRun.associatedGameId !== null) {
        return { label: "Other game", tone: "neutral" };
      }
      return { label: "Account run", tone: "neutral" };
    }
  }
  if (isSelected && linkedMatch) {
    return { label: "Matching result", tone: "good" };
  }
  return null;
}

export function SavedResultsPanel({
  refinedId,
  onSelected,
}: {
  refinedId?: string | undefined;
  onSelected?: ((run: SavedGenerationRun) => void) | undefined;
}) {
  const selection = useGenerationSelection();
  const savedGameId = useStudioSavedGameId();
  const [issue, setIssue] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const refreshHistory = selection?.refreshHistory;
  useEffect(() => {
    if (selection?.storage !== "memory") refreshHistory?.();
  }, [refreshHistory, selection?.storage]);

  const activeId = selection?.current?.id ?? null;
  const linkedMatch = Boolean(selection?.linkedMatch);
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
      const fromHistory: SavedGenerationRun | null =
        hRun.available && hRun.input && hRun.result
          ? {
              id: hRun.id,
              inputDigest: hRun.input,
              resultDigest: hRun.result,
              createdAt: hRun.createdAt,
              seedBudget: hRun.seeds,
              ...(existing?.savedRun?.retained !== undefined
                ? { retained: existing.savedRun.retained }
                : {}),
            }
          : (existing?.savedRun ?? null);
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
        badge: rowBadge(historyRun, savedGameId, id === activeId, linkedMatch),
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
    linkedMatch,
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
      const isLinked = Boolean(
        savedGameId && row.historyRun?.associatedGameId === savedGameId,
      );
      selection.select(row.savedRun, verified.report, {
        linkedMatch: isLinked,
        frozen,
      });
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
      className="ui-panel generation-saved-panel"
      data-tour="generate-saved-results"
      aria-label="Saved results"
    >
      <div className="ui-panel-header">
        <h2 className="ui-heading">Saved results</h2>
        <span className="ui-label">24h retention</span>
      </div>
      <div className="ui-panel-body generation-saved-panel-body">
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
              <button
                type="button"
                className="button button-secondary"
                onClick={selection.retryRecovery}
              >
                Retry
              </button>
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
                      <span
                        className={`ui-chip${
                          row.badge.tone === "good"
                            ? " ui-chip-good"
                            : row.badge.tone === "attention"
                              ? " ui-chip-attention"
                              : ""
                        }`}
                      >
                        {row.badge.label}
                      </span>
                    )}
                  </button>
                  <details className="generation-saved-row-details">
                    <summary>Details</summary>
                    <dl className="generation-saved-meta">
                      <div>
                        <dt>Run ID</dt>
                        <dd>
                          <code>{row.id}</code>
                        </dd>
                      </div>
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
              Completed and short searches with results appear here for 24
              hours.
            </p>
          )
        )}
        {refinedId && activeId === refinedId && (
          <p role="status" className="generation-rail-note">
            Saved a new result. Verify it before export.
          </p>
        )}
        {issue && (
          <p role="alert" className="generation-rail-alert">
            {issue}
          </p>
        )}
      </div>
    </section>
  );
}
