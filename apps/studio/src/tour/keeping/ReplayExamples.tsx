import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { count } from "../../overview/format";
import { ServiceError } from "../../targets/service";
import type { VerifiedReplay } from "../../targets/service";
import type { TourAttempt } from "../scene";
import { fileExamples, prepareFile, verifyFile } from "./files";
import type { FileKind } from "./files";

const choices = [
  {
    kind: "pool",
    label: "Pool",
    description: "Meets the plan.",
  },
  {
    kind: "diagnostic",
    label: "Diagnostic",
    description: "5,442 results short.",
  },
] as const;

type Status =
  | { type: "working"; text: string }
  | { type: "replayed"; replay: VerifiedReplay }
  | { type: "error"; text: string; signedOut: boolean }
  | null;

function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

export function ReplayExamples({
  lifetime,
  controlsHost,
  attempt,
}: {
  lifetime: AbortSignal;
  controlsHost: HTMLDivElement | null | undefined;
  attempt?: TourAttempt | undefined;
}) {
  const [opened, setOpened] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const files = useRef(new Map<FileKind, File>());
  const pending = useRef<AbortController | null>(null);
  const verifyPool = useRef<HTMLButtonElement>(null);
  const chooser = useId();
  useLayoutEffect(() => {
    if (attempt && opened) verifyPool.current?.focus();
  }, [attempt, opened]);

  async function useFile(kind: FileKind, action: "download" | "replay") {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const signal = AbortSignal.any([lifetime, controller.signal]);
    if (signal.aborted) return;
    setStatus({
      type: "working",
      text: action === "download" ? "Preparing export…" : "Verifying replay…",
    });
    try {
      const file = files.current.get(kind) ?? (await prepareFile(kind, signal));
      signal.throwIfAborted();
      files.current.set(kind, file);
      if (action === "replay") {
        const replay = await verifyFile(file, kind, signal);
        signal.throwIfAborted();
        if (attempt && kind === "pool" && !attempt.outcome) {
          attempt.complete(
            `Verified pool replay · ${count(replay.run.retained.count)} of ${count(replay.spec.poolSize)} kept.`,
          );
          return;
        }
        setStatus({ type: "replayed", replay });
      } else {
        downloadFile(file);
        setStatus(null);
      }
    } catch (cause) {
      if (signal.aborted) return;
      const signedOut = cause instanceof ServiceError && cause.status === 401;
      if (
        attempt &&
        kind === "pool" &&
        action === "replay" &&
        !attempt.outcome
      ) {
        attempt.fail(
          signedOut
            ? new Error(
                "Your session expired. Sign in again before retrying verification.",
              )
            : cause,
        );
        return;
      }
      setStatus({
        type: "error",
        signedOut,
        text: signedOut
          ? "Sign in to use the sample files, then come back and try the file again."
          : cause instanceof Error
            ? cause.message
            : "The sample file could not be opened. Try again.",
      });
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  function toggleReplay() {
    if (opened) {
      pending.current?.abort();
      setStatus(null);
    }
    setOpened(!opened);
  }

  function downloadButton(kind: FileKind) {
    return (
      <button
        className="button button-secondary"
        type="button"
        key={kind}
        onClick={() => void useFile(kind, "download")}
      >
        Download {kind}
      </button>
    );
  }

  const standalone = controlsHost === undefined;
  const controls = (
    <>
      {!standalone && choices.map(({ kind }) => downloadButton(kind))}
      {attempt?.outcome === undefined && (
        <button
          className="button button-secondary"
          type="button"
          aria-expanded={opened}
          aria-controls={chooser}
          data-tour-focus={attempt ? "" : undefined}
          onClick={toggleReplay}
        >
          Open replay
        </button>
      )}
      <div id={chooser} className="keeping-replay-chooser" hidden={!opened}>
        <p>
          {standalone
            ? "Choose an example JSON file to verify and reopen here."
            : "Choose a sample file to verify."}
        </p>
        <div className="keeping-actions">
          {choices.map(({ kind }) => (
            <button
              className="button button-secondary"
              type="button"
              key={kind}
              ref={kind === "pool" ? verifyPool : undefined}
              aria-label={attempt ? undefined : `Verify ${kind} example`}
              disabled={status?.type === "working"}
              onClick={() => void useFile(kind, "replay")}
            >
              Verify {kind}
              {standalone && " example"}
            </button>
          ))}
        </div>
      </div>
      {status?.type === "working" && (
        <p className="keeping-replay-status" role="status">
          {status.text}
        </p>
      )}
      {status?.type === "error" && (
        <p className="keeping-replay-status" role="alert">
          {status.text}{" "}
          {status.signedOut && (
            <a href="/sign-in" target="_blank" rel="noreferrer">
              Sign in in a new tab
            </a>
          )}
        </p>
      )}
      {status?.type === "replayed" && (
        <div
          className="keeping-panel keeping-verified keeping-replay-status"
          role="status"
        >
          <h3>Verified {status.replay.bundle.kind} replay</h3>
          <p>
            {status.replay.bundle.kind === "pool"
              ? "Targets met"
              : "Pool checks failed"}{" "}
            · {count(status.replay.run.retained.count)} of{" "}
            {count(status.replay.spec.poolSize)} kept
          </p>
          <p>
            Seed {count(status.replay.spec.seed)} ·{" "}
            {count(status.replay.spec.budget)} draws
          </p>
          <p>
            {status.replay.run.lastFillAt === null
              ? `${count(status.replay.spec.poolSize - status.replay.run.retained.count)} results missing`
              : `Pool filled at draw ${count(status.replay.run.lastFillAt)}`}
          </p>
        </div>
      )}
    </>
  );

  return (
    <>
      <ul className="keeping-file-list">
        {choices.map(({ kind, label, description }) => {
          const { run, spec } = fileExamples[kind];
          return (
            <li className="keeping-panel keeping-file-row" key={kind}>
              <div>
                <h3>{label}</h3>
                <p className="keeping-facts">
                  {count(spec.poolSize)} planned · {count(run.retained.n)} kept
                </p>
                <p>{description}</p>
              </div>
              {standalone && downloadButton(kind)}
            </li>
          );
        })}
      </ul>
      {standalone
        ? controls
        : controlsHost &&
          createPortal(
            <div
              className="keeping-replay-controls"
              role="group"
              aria-label="Sample replay files"
            >
              {controls}
            </div>,
            controlsHost,
          )}
    </>
  );
}
