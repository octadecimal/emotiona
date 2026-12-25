import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  changeGenerationJob,
  generationMessage,
  GenerationEvidenceError,
  GenerationOwnerError,
  GenerationRequestError,
  invalidGeneration,
  missingGeneration,
  readGenerationInput,
  readGenerationJob,
  readGenerationProgress,
  readGenerationResult,
  requireGenerationOwner,
} from "../runs/client";
import type { GenerationJob } from "../runs/client";
import {
  generationDeadline,
  observeDiscovery,
  renewGenerationDeadline,
  withGenerationControl,
} from "../runs/live-state";
import { readRunDraft } from "../runs/draft-identity";
import type { RunDraftIdentity } from "../runs/draft-identity";
import type { DiscoveryClock, LiveGeneration } from "../runs/live-state";
import {
  generationRunHash,
  jobProgressReport,
  jobReport,
  lacksKeptSplits,
  readKeptSplits,
} from "../runs/report";
import type { GenerationReport } from "../runs/report";
import { useGenerationSelection } from "../runs/selection";
import type { SavedGenerationRun } from "../runs/selection";

export type Frame = { time: number; segment: number; report: GenerationReport };
type Connection =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "stopped"
  | "wrong-owner"
  | "unavailable";

const maxFrames = 128;
const statusInterval = 250;
const progressInterval = 250;
const pausedInterval = 2500;
const retryInterval = 3000;

export function isWorking(job: GenerationJob | null) {
  return job?.state === "queued" || job?.state === "running";
}

function verifyJob(
  next: GenerationJob,
  live: LiveGeneration,
  previous: GenerationJob | null,
) {
  if (
    (live.inputDigest && next.inputDigest !== live.inputDigest) ||
    (previous &&
      (previous.inputDigest !== next.inputDigest ||
        previous.snapshotHash !== next.snapshotHash ||
        previous.cursor > next.cursor ||
        (previous.expiresAt !== null && previous.state !== next.state)))
  )
    invalidGeneration();
  return next;
}

export function useLiveGeneration(
  live: LiveGeneration,
  owner: string,
  onSaved: (run: SavedGenerationRun) => void,
) {
  const selection = useGenerationSelection();
  const storage = selection?.storage ?? "persistent";
  const [job, setJob] = useState<GenerationJob | null>(null);
  const [frames, setFrames] = useState<readonly Frame[]>([]);
  const [saved, setSaved] = useState<SavedGenerationRun | null>(null);
  const [connection, setConnection] = useState<Connection>("connecting");
  const [ownerVerified, setOwnerVerified] = useState(false);
  const [segment, setSegment] = useState(0);
  const [pressure, setPressure] = useState(false);
  const [settled, setSettled] = useState(false);
  // Undefined until the run's input is read.
  const [frozen, setFrozen] = useState<RunDraftIdentity | null>();
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const poll = useRef<AbortController | null>(null);
  const mutation = useRef<AbortController | null>(null);
  const latest = useRef<GenerationReport | null>(null);
  const boundJob = useRef<GenerationJob | null>(null);
  const inputIdentity = useRef<{ digest: string; hash: string } | null>(null);
  const clock = useRef<DiscoveryClock>({
    elapsed: 0,
    observedAt: null,
    segment: 0,
  });
  const archive = useEffectEvent(onSaved);

  useEffect(
    () => () => {
      if (mutation.current) {
        mutation.current.abort();
        mutation.current = null;
        setBusy(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (busy) return;
    const request = new AbortController();
    poll.current = request;
    const { signal } = request;
    let timer: number | undefined;
    let knownOwner = false;
    let reading = false;
    let throttleAfter = 0;
    let retryAfter = 0;
    let queuedTicks = 0;
    let pendingTerminal: GenerationJob | null = null;
    let finished = false;
    let deliveredResult = false;

    function stop(state: Connection, message: string) {
      request.abort();
      window.clearTimeout(timer);
      setPressure(false);
      if (state === "wrong-owner") setOwnerVerified(false);
      setConnection(state);
      setIssue(message);
    }

    async function handleFailure(error: unknown) {
      if (signal.aborted) return;
      if (
        error instanceof GenerationRequestError &&
        (error.status === 404 || error.status === 409)
      ) {
        try {
          await requireGenerationOwner(owner, signal);
          if (signal.aborted) return;
          if (error.status === 404) {
            stop("unavailable", "This search has expired or is unavailable.");
            return;
          }
        } catch (accountError) {
          error = accountError;
        }
      }
      if (signal.aborted) return;
      if (error instanceof GenerationOwnerError) {
        stop("wrong-owner", error.message);
      } else if (
        error instanceof GenerationEvidenceError ||
        (error instanceof GenerationRequestError &&
          error.status < 500 &&
          error.status !== 429)
      ) {
        stop("stopped", generationMessage(error));
      } else {
        clock.current = observeDiscovery(
          clock.current,
          false,
          performance.now(),
        );
        setConnection("reconnecting");
      }
    }

    async function observe(next: GenerationJob) {
      reading = true;
      try {
        if (!inputIdentity.current) {
          const input = await readGenerationInput(live.id, signal);
          if (signal.aborted) return;
          inputIdentity.current = {
            digest: input.digest,
            hash: generationRunHash(input.data, next),
          };
          setFrozen(readRunDraft(input.data));
        }
        const identity = inputIdentity.current;
        let result:
          Awaited<ReturnType<typeof readGenerationResult>> | undefined;
        if (next.expiresAt !== null) {
          try {
            result = await readGenerationResult(live.id, signal);
          } catch (error) {
            if (!missingGeneration(error)) throw error;
          }
        }
        const resultReport = result
          ? jobReport(result.data, next, identity.hash)
          : null;
        const needTail =
          resultReport !== null &&
          resultReport.recentSeeds === undefined &&
          latest.current?.recentSeeds === undefined;
        const progress =
          (result && !needTail) ||
          (!result && latest.current && latest.current.searched >= next.cursor)
            ? null
            : await readGenerationProgress(live.id, signal).catch((error) => {
                // Best-effort tail metadata when /result already arrived; surface
                // progress errors normally when /result is still absent.
                if (result) return null;
                throw error;
              });
        if (signal.aborted) return;
        const progressReport = progress
          ? jobProgressReport(progress.data, next, identity.hash)
          : null;
        const recentSeeds =
          resultReport?.recentSeeds ??
          progressReport?.recentSeeds ??
          latest.current?.recentSeeds;
        const report = resultReport
          ? recentSeeds && resultReport.recentSeeds === undefined
            ? { ...resultReport, recentSeeds }
            : resultReport
          : progressReport;
        if (report) {
          const previous = latest.current;
          if (previous && previous.searched > report.searched)
            invalidGeneration();
          if (
            !previous ||
            previous.searched < report.searched ||
            (resultReport !== null && !deliveredResult)
          ) {
            if (resultReport !== null) {
              deliveredResult = true;
            }
            const { elapsed, segment } = clock.current;
            setFrames((frames) => [
              ...frames.slice(-(maxFrames - 1)),
              {
                time: Math.max(
                  Math.round(elapsed),
                  (frames.at(-1)?.time ?? -1) + 1,
                ),
                segment,
                report,
              },
            ]);
          }
          latest.current = report;
          if (next.expiresAt === null && report.searched > 0) {
            throttleAfter = performance.now() + progressInterval;
          }
        }
        if (result) {
          const ref = {
            id: live.id,
            inputDigest: identity.digest,
            resultDigest: result.digest,
          };
          setSaved(ref);
          archive(ref);
        }
        setPressure(false);
        retryAfter = 0;
        if (next.expiresAt !== null) {
          finished = true;
          pendingTerminal = null;
          setSettled(true);
          window.clearTimeout(timer);
        }
      } catch (error) {
        if (signal.aborted) return;
        retryAfter = performance.now() + retryInterval;
        if (
          error instanceof GenerationRequestError &&
          error.status === 429 &&
          error.resource === "worker_slots"
        ) {
          setPressure(true);
        } else await handleFailure(error);
      } finally {
        reading = false;
        const queuedTerminal = pendingTerminal;
        if (queuedTerminal && !finished && !signal.aborted && !reading) {
          pendingTerminal = null;
          void observe(queuedTerminal);
        }
      }
    }

    async function update() {
      timer = undefined;
      let delay = statusInterval;
      try {
        if (!knownOwner) {
          await requireGenerationOwner(owner, signal);
          knownOwner = true;
          if (signal.aborted) return;
          setOwnerVerified(true);
        }
        let next = verifyJob(
          await readGenerationJob(live.id, signal),
          live,
          boundJob.current,
        );
        if (signal.aborted) return;

        const deadline =
          storage === "memory"
            ? generationDeadline(owner, live.id, "memory")
            : generationDeadline(owner, live.id);
        if (isWorking(next) && deadline !== null && Date.now() >= deadline) {
          next = await withGenerationControl(
            owner,
            live.id,
            signal,
            async () => {
              const current = verifyJob(
                await readGenerationJob(live.id, signal),
                live,
                boundJob.current,
              );
              const latestDeadline =
                storage === "memory"
                  ? generationDeadline(owner, live.id, "memory")
                  : generationDeadline(owner, live.id);
              if (
                !isWorking(current) ||
                latestDeadline === null ||
                Date.now() < latestDeadline
              )
                return current;
              try {
                return verifyJob(
                  await changeGenerationJob(live.id, "pause", owner, signal),
                  live,
                  current,
                );
              } catch (error) {
                if (
                  !(error instanceof GenerationRequestError) ||
                  error.status !== 409 ||
                  error.code === "job_owner_changed"
                )
                  throw error;
                const raced = verifyJob(
                  await readGenerationJob(live.id, signal),
                  live,
                  current,
                );
                if (isWorking(raced)) throw error;
                return raced;
              }
            },
          );
        }
        if (signal.aborted) return;

        clock.current = observeDiscovery(
          clock.current,
          next.state === "running",
          performance.now(),
        );
        setSegment(clock.current.segment);
        boundJob.current = next;
        setJob(next);
        setConnection("connected");
        if (next.state === "paused") delay = pausedInterval;
        else if (
          isWorking(next) &&
          next.cursor === 0 &&
          !pressure &&
          queuedTicks++ < 4
        ) {
          delay = 75;
        }
        const newEvidence =
          !latest.current || latest.current.searched < next.cursor;
        const now = performance.now();
        const readyToRead =
          now >= retryAfter &&
          (next.expiresAt !== null || !latest.current || now >= throttleAfter);
        if (next.expiresAt !== null && reading && now >= retryAfter) {
          pendingTerminal = next;
        } else if (
          !reading &&
          (next.expiresAt !== null || newEvidence) &&
          readyToRead
        ) {
          void observe(next);
        }
      } catch (error) {
        await handleFailure(error);
        delay = retryInterval;
      }
      if (!signal.aborted && !finished)
        timer = window.setTimeout(() => void update(), delay);
    }

    function reconnect() {
      if (timer === undefined) return;
      window.clearTimeout(timer);
      void update();
    }
    void update();
    window.addEventListener("online", reconnect);
    return () => {
      request.abort();
      window.clearTimeout(timer);
      window.removeEventListener("online", reconnect);
      clock.current = observeDiscovery(clock.current, false, performance.now());
    };
  }, [attempt, busy, live, owner, storage]);

  const last = frames.at(-1);
  useEffect(() => {
    if (!saved || !last || !lacksKeptSplits(last.report)) return;
    const request = new AbortController();
    void readKeptSplits(last.report, saved, request.signal)
      .then((report) => {
        if (!request.signal.aborted)
          setFrames((frames) =>
            frames.map((frame) =>
              frame === last ? { ...frame, report } : frame,
            ),
          );
      })
      .catch(() => {
        // The result stands without its splits.
      });
    return () => request.abort();
  }, [last, saved]);

  async function control(action: "pause" | "resume" | "cancel") {
    if (mutation.current) return;
    const request = new AbortController();
    const { signal } = request;
    mutation.current = request;
    poll.current?.abort();
    setBusy(true);
    setIssue("");
    try {
      const next = await withGenerationControl(
        owner,
        live.id,
        signal,
        async () => {
          if (action === "resume") {
            if (storage === "memory")
              renewGenerationDeadline(owner, live, "memory");
            else renewGenerationDeadline(owner, live);
          }
          return verifyJob(
            await changeGenerationJob(live.id, action, owner, signal),
            live,
            boundJob.current,
          );
        },
      );
      if (signal.aborted) return;
      boundJob.current = next;
      setJob(next);
    } catch (error) {
      if (!signal.aborted) setIssue(generationMessage(error));
    } finally {
      if (!signal.aborted) {
        mutation.current = null;
        setBusy(false);
      }
    }
  }

  function reconnect() {
    setIssue("");
    setOwnerVerified(false);
    setConnection("connecting");
    setAttempt((previous) => previous + 1);
  }

  return {
    job,
    frames,
    saved,
    frozen,
    connection,
    ownerVerified,
    segment,
    pressure,
    settled,
    issue,
    busy,
    control,
    reconnect,
  };
}
