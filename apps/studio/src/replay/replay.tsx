import * as Dialog from "@radix-ui/react-dialog";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { count, times } from "../overview/format";
import { sendStudioRequest } from "../service-transport";
import {
  bundleKind,
  createServiceClient,
  MAX_SEED,
  PAYOUTS,
} from "../targets/service";
import type {
  ReplaySource,
  ReplayedRun,
  VerifiedReplay,
} from "../targets/service";
import type { Visibility } from "../games/client";
import { createSymbolClient } from "../symbols/client";
import type {
  SymbolExportSource,
  VerifiedSymbolReplay,
} from "../symbols/files";
import { SymbolCheckResults } from "../symbols/checks";
import { SymbolReplayInspection } from "../symbols/replay-inspection";
import { MAX_SYMBOL_BUNDLE_BYTES } from "../symbols/wire";
import { CheckResults } from "./checks";
import {
  createReelWorkspaceClient,
  postReelWorkspace,
} from "../reels/workspace/service";
import type { VerifiedReelReplay } from "../reels/workspace/service";
import type { HistoryRun } from "../reels/workspace/comparison";
import {
  Checks as ReelChecks,
  Buckets as ReelBuckets,
} from "../reels/workspace/views";
import { SeedDetail } from "../reels/workspace/seed-detail";
import "../reels/workspace/workspace.css";

const service = createServiceClient(sendStudioRequest);
const symbols = createSymbolClient(sendStudioRequest);

const reels = createReelWorkspaceClient(postReelWorkspace);
type ReelExportSource = Extract<HistoryRun, { apiVersion: 3 }>;
export type FileExportSource =
  ReplaySource | SymbolExportSource | ReelExportSource;
type FileReplay = VerifiedReplay | VerifiedSymbolReplay | VerifiedReelReplay;

function isReelReplay(replayed: FileReplay): replayed is VerifiedReelReplay {
  return "submitted" in replayed && "bundle" in replayed;
}

function replayGame(replayed: FileReplay) {
  return isReelReplay(replayed) ? replayed.bundle : replayed;
}

function declaredVersion(raw: string): "reel" | "symbol" | "fixed" {
  // Dispatch uses the declared file version only. The selected reader receives
  // the original text and checks it for duplicate names and invalid tokens.
  try {
    const file: unknown = JSON.parse(raw);
    if (
      typeof file === "object" &&
      file !== null &&
      Object.hasOwn(file, "bundleVersion")
    )
      return Reflect.get(file, "bundleVersion") === 3 ? "reel" : "symbol";
  } catch {
    // The selected reader reports the invalid document.
  }
  return "fixed";
}

async function openFile(file: File, signal: AbortSignal): Promise<FileReplay> {
  if (file.size > MAX_SYMBOL_BUNDLE_BYTES)
    throw new Error("Open an Emotiona JSON file of at most 16 MiB.");
  let raw: string;
  try {
    raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      await file.arrayBuffer(),
    );
  } catch {
    throw new Error("Open an Emotiona JSON file encoded as UTF-8.");
  }
  signal.throwIfAborted();
  switch (declaredVersion(raw)) {
    case "reel":
      return reels.replay(raw, undefined, signal);
    case "symbol":
      return symbols.replayJson(raw, signal);
    case "fixed":
      return service.replayJson(raw, signal);
  }
}

export function ExportButton({ source }: { source: FileExportSource }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const pending = useRef<AbortController | null>(null);

  useLayoutEffect(() => () => pending.current?.abort(), []);

  async function download() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      const checks =
        "submitted" in source ? source.submitted.run.checks : source.run.checks;
      const kind = bundleKind(checks);
      let fingerprint: string;
      let raw: string | Uint8Array<ArrayBuffer>;
      if ("apiVersion" in source) {
        raw = Uint8Array.from(await reels.export(source, controller.signal));
        fingerprint =
          source.edit?.fingerprint ?? source.submitted.runFingerprint;
      } else {
        const bundle =
          "submitted" in source
            ? await symbols.exportBundle(source, controller.signal)
            : await service.exportBundle(source, controller.signal);
        raw = JSON.stringify(bundle);
        fingerprint = bundle.fingerprint;
      }
      const url = URL.createObjectURL(
        new Blob([raw], { type: "application/json" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = `emotiona-${kind}-${fingerprint.slice(0, 12)}.json`;
      document.body.append(link);
      try {
        link.click();
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 0);
      }
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(
          cause instanceof Error ? cause.message : "Export failed. Try again.",
        );
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <div className="replay-export">
      <button
        type="button"
        className="button button-primary"
        aria-disabled={busy}
        onClick={() => void download()}
      >
        Export{" "}
        {bundleKind(
          "submitted" in source
            ? source.submitted.run.checks
            : source.run.checks,
        )}{" "}
        JSON
      </button>
      {busy && <p role="status">Preparing export…</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export interface ReplayLauncherProps {
  gameId?: string;
  onReplay?: (replayed: VerifiedReplay) => void;
  onSymbolReplay?: ((replayed: VerifiedSymbolReplay) => void) | undefined;
  onReelReplay?: ((replayed: VerifiedReelReplay) => void) | undefined;
  onOpenChange?: (open: boolean) => void;
  audience?: Visibility | undefined;
}

export function ReplayLauncher({
  gameId,
  onReplay,
  onSymbolReplay,
  onReelReplay,
  onOpenChange,
  audience,
}: ReplayLauncherProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [foreign, setForeign] = useState<FileReplay>();
  const [sameGame, setSameGame] = useState<FileReplay>();
  const pending = useRef<AbortController | null>(null);
  const imported = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const replayTitle = useRef<HTMLHeadingElement>(null);
  const fileField = useId();
  const foreignSpec =
    foreign && ("submitted" in foreign ? foreign.submitted.spec : foreign.spec);

  useLayoutEffect(() => () => pending.current?.abort(), []);
  useLayoutEffect(() => {
    if (foreign || sameGame)
      replayTitle.current?.focus({ preventScroll: true });
  }, [foreign, sameGame]);

  function changeOpen(next: boolean) {
    if (!next) {
      pending.current?.abort();
      pending.current = null;
      setBusy(false);
      setError(undefined);
      setForeign(undefined);
      setSameGame(undefined);
    } else {
      imported.current = false;
    }
    setOpen(next);
    onOpenChange?.(next);
  }

  async function read(file: File) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      const replayed = await openFile(file, controller.signal);
      if (controller.signal.aborted || pending.current !== controller) return;
      if (isReelReplay(replayed)) {
        if (gameId === replayed.bundle.gameId && onReelReplay)
          setSameGame(replayed);
        else setForeign(replayed);
      } else if ("submitted" in replayed) {
        if (gameId === replayed.gameId && onSymbolReplay) setSameGame(replayed);
        else setForeign(replayed);
      } else if (gameId === replayed.gameId && onReplay) {
        if (audience) setSameGame(replayed);
        else commit(replayed);
      } else {
        setForeign(replayed);
      }
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(
          cause instanceof Error
            ? cause.message
            : "Replay could not be opened.",
        );
    } finally {
      if (!controller.signal.aborted && pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  function commit(replayed: FileReplay) {
    if (replayGame(replayed).gameId !== gameId) return;
    if (isReelReplay(replayed)) {
      if (!onReelReplay) return;
      try {
        onReelReplay(replayed);
        imported.current = true;
        changeOpen(false);
      } catch (cause) {
        setError(
          cause instanceof Error ? cause.message : "Could not add replay.",
        );
      }
      return;
    }
    if ("submitted" in replayed) {
      if (!onSymbolReplay) return;
      imported.current = true;
      changeOpen(false);
      onSymbolReplay(replayed);
      return;
    }
    if (!onReplay) return;
    imported.current = true;
    changeOpen(false);
    onReplay(replayed);
  }

  return (
    <Dialog.Root open={open} onOpenChange={changeOpen}>
      <Dialog.Trigger asChild>
        <button type="button" ref={trigger} className="button button-secondary">
          Open replay
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content
          className={`dialog-card replay-dialog${foreign ? " replay-dialog-wide" : ""}`}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (!imported.current)
              trigger.current?.focus({ preventScroll: true });
          }}
        >
          {sameGame ? (
            <>
              <Dialog.Title
                className="dialog-title"
                ref={replayTitle}
                tabIndex={-1}
              >
                Add replay to game?
              </Dialog.Title>
              <Dialog.Description className="dialog-description">
                {"submitted" in sameGame && !isReelReplay(sameGame) ? (
                  "Add a new session-only Symbols run. It will be cleared when this workspace closes."
                ) : (
                  <>
                    This verified replay will become a new run in this game’s
                    history.{" "}
                    {audience === "public"
                      ? "Signed-in members can view and copy the run, including its diagnostics and swaps."
                      : "Only you can open this private game."}
                  </>
                )}
              </Dialog.Description>
              {error && <p role="alert">{error}</p>}
              <div className="dialog-actions">
                <Dialog.Close className="button button-secondary">
                  Cancel
                </Dialog.Close>
                <button
                  className="button button-primary"
                  type="button"
                  onClick={() => commit(sameGame)}
                >
                  Add replay
                </button>
              </div>
            </>
          ) : foreign && foreignSpec ? (
            <>
              <Dialog.Title
                className="dialog-title"
                ref={replayTitle}
                tabIndex={-1}
              >
                {replayGame(foreign).title} replay
              </Dialog.Title>
              <Dialog.Description className="dialog-description">
                Read-only replay · Seed {count(foreignSpec.seed)} ·{" "}
                {count(foreignSpec.budget)} draws
                {foreign.swaps.length > 0 &&
                  ` · ${count(foreign.swaps.length)} recorded ${foreign.swaps.length === 1 ? "swap" : "swaps"}`}
              </Dialog.Description>
              <div className="dialog-actions replay-return">
                <Dialog.Close asChild>
                  <button className="button button-secondary" type="button">
                    Return
                  </button>
                </Dialog.Close>
              </div>
              {isReelReplay(foreign) ? (
                <ReelReplayInspection replayed={foreign} />
              ) : "submitted" in foreign ? (
                <>
                  <SymbolCheckResults submitted={foreign.submitted} />
                  <SymbolReplayInspection replayed={foreign} client={symbols} />
                </>
              ) : (
                <>
                  <CheckResults run={foreign.run} spec={foreign.spec} />
                  <SeedInspection replayed={foreign} />
                </>
              )}
            </>
          ) : (
            <>
              <Dialog.Title className="dialog-title">Open replay</Dialog.Title>
              <Dialog.Description className="dialog-description">
                Select a pool or diagnostic JSON file to verify and reopen.
              </Dialog.Description>
              <div className="name-field replay-file">
                <label htmlFor={fileField}>Emotiona JSON file</label>
                <input
                  id={fileField}
                  type="file"
                  accept=".json,application/json"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = "";
                    if (file) void read(file);
                  }}
                />
                {busy && <p role="status">Verifying replay…</p>}
                {error && <p role="alert">{error}</p>}
              </div>
              <div className="dialog-actions">
                <Dialog.Close asChild>
                  <button className="button button-secondary" type="button">
                    Cancel
                  </button>
                </Dialog.Close>
              </div>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function SeedInspection({ replayed }: { replayed: ReplayedRun }) {
  const { spec, run, edit } = replayed;
  const id = useId();
  const [seed, setSeed] = useState("");
  const value = Number(seed);
  const offset = value - spec.seed;
  const bucket =
    seed !== "" && Number.isInteger(value)
      ? run.drawBuckets[offset]
      : undefined;
  const slot = bucket === undefined ? -1 : edit.shuffledSeeds.indexOf(value);

  return (
    <div className="name-field replay-seed">
      <label htmlFor={id}>Inspect seed</label>
      <input
        id={id}
        type="number"
        min={0}
        max={MAX_SEED}
        step={1}
        value={seed}
        onChange={(event) => setSeed(event.currentTarget.value)}
      />
      <output aria-live="polite" htmlFor={id}>
        {bucket === undefined
          ? seed
            ? "This seed is outside the run."
            : "Enter a seed ID to see its draw and payout."
          : `Draw ${count(offset + 1)} · ${times(PAYOUTS[bucket])} payout · ${slot === -1 ? "Discarded" : `Retained at sampling position ${count(slot + 1)}`}`}
      </output>
    </div>
  );
}

function ReelReplayInspection({ replayed }: { replayed: VerifiedReelReplay }) {
  const [seed, setSeed] = useState<number>();
  const { gameId, title, fingerprint } = replayed.bundle;
  const entry: ReelExportSource = {
    ...replayed,
    apiVersion: 3,
    gameId,
    gameTitle: title,
    label: title,
    id: fingerprint,
  };

  return (
    <div className="reel-run-view">
      <ReelChecks entry={entry} />
      <ReelBuckets entry={entry} busy={false} onInspect={setSeed} />
      {seed !== undefined && (
        <SeedDetail
          key={seed}
          entry={entry}
          seed={seed}
          client={reels}
          busy={false}
          onClose={() => setSeed(undefined)}
          onSwap={undefined}
        />
      )}
    </div>
  );
}
