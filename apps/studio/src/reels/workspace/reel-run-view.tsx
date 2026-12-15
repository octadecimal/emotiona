import type { Ref } from "react";
import { useRef, useState } from "react";
import { ExportButton, ReplayLauncher } from "../../replay/replay";
import type { ReplayLauncherProps } from "../../replay/replay";
import { createArrangementClient } from "../search/client";
import { ArrangementSearch } from "../search/arrangement-search";
import type { ArrangementVariant } from "../search/arrangement-search";
import type { ReelSwap } from "../draft/wire";
import type { SwapResult } from "../../targets/service";
import type { HistoryRun } from "./comparison";
import { SeedDetail } from "./seed-detail";
import { Buckets, Checks, Overview, Playback } from "./views";
import { useReelOperation } from "./use-reel-operation";
import { createReelWorkspaceClient, postReelWorkspace } from "./service";
import "./workspace.css";

export const reelClient = createReelWorkspaceClient(postReelWorkspace);
const arrangement = createArrangementClient((body, signal) =>
  postReelWorkspace("search", body, signal),
);

type ReelEntry = Extract<HistoryRun, { apiVersion: 3 }>;

export function ReelRunView({
  entry,
  view,
  headingRef,
  onRecover,
  onSwaps,
  onVariant,
  replay,
}: {
  entry: ReelEntry;
  view: "Overview" | "Playback" | "Buckets" | "Checks" | "Optimize";
  headingRef: Ref<HTMLHeadingElement>;
  onRecover?: (() => void) | undefined;
  onSwaps?:
    ((swaps: readonly ReelSwap[], edit: SwapResult) => void) | undefined;
  onVariant: (
    variant: ArrangementVariant,
    signal: AbortSignal,
  ) => Promise<void>;
  replay?: ReplayLauncherProps | undefined;
}) {
  const [seed, setSeed] = useState<number>();
  const [status, setStatus] = useState("");
  const trigger = useRef<HTMLElement | null>(null);
  const operation = useReelOperation();

  function inspect(next: number) {
    trigger.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setSeed(next);
  }

  function update(swaps: readonly ReelSwap[], replacement?: number) {
    if (!onSwaps) return;
    setStatus("");
    void operation.perform(async (signal) => {
      const edit = await reelClient.swap(entry.submitted, swaps, signal);
      signal.throwIfAborted();
      onSwaps(swaps, edit);
      setSeed(replacement);
      setStatus(replacement === undefined ? "Swap undone." : "Seed swapped.");
    });
  }

  return (
    <div className="reel-run-view">
      {view === "Overview" && (
        <Overview entry={entry} onRecover={onRecover} headingRef={headingRef} />
      )}
      {view === "Playback" && (
        <Playback entry={entry} onInspect={inspect} headingRef={headingRef} />
      )}
      {view === "Buckets" && (
        <Buckets
          entry={entry}
          busy={operation.busy}
          headingRef={headingRef}
          onInspect={inspect}
          onUndo={
            onSwaps ? () => update(entry.swaps?.slice(0, -1) ?? []) : undefined
          }
        />
      )}
      {view === "Checks" && (
        <Checks entry={entry} onRecover={onRecover} headingRef={headingRef}>
          <div className="replay-actions">
            <ExportButton
              key={entry.edit?.fingerprint ?? entry.submitted.runFingerprint}
              source={entry}
            />
            {replay && <ReplayLauncher {...replay} />}
          </div>
        </Checks>
      )}
      {view === "Optimize" && (
        <>
          <h2 tabIndex={-1} ref={headingRef}>
            Optimize strip order
          </h2>
          <ArrangementSearch
            source={{
              runId: entry.id,
              label: entry.label,
              spec: entry.submitted.spec,
              swaps: entry.swaps ?? [],
            }}
            search={arrangement}
            onGenerate={onVariant}
          />
        </>
      )}
      {seed !== undefined && (
        <SeedDetail
          key={seed}
          entry={entry}
          seed={seed}
          client={reelClient}
          busy={operation.busy}
          onClose={() => {
            setSeed(undefined);
            if (trigger.current?.isConnected) trigger.current.focus();
          }}
          onSwap={
            view === "Buckets" && onSwaps
              ? (_, retainedSeed, replacementSeed) =>
                  update(
                    [...(entry.swaps ?? []), { retainedSeed, replacementSeed }],
                    replacementSeed,
                  )
              : undefined
          }
        />
      )}
      {operation.error && <p role="alert">{operation.error}</p>}
      <p role="status">{operation.busy ? "Verifying reel edit…" : status}</p>
    </div>
  );
}
