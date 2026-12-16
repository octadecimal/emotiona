import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  changeGenerationJob,
  generationMessage,
  isCount,
  jobIdPattern,
  missingGeneration,
  readGenerationInput,
  readGenerationJob,
  readGenerationProgress,
  readGenerationResult,
} from "./client";
import type { GenerationJob } from "./client";
import { invalidGeneration } from "./client";
import { generationRunHash, jobReport } from "./report";
import type { GenerationReport } from "./report";
import type { SavedGenerationRun } from "./selection";

export type LiveGeneration = {
  id: string;
  seconds: number;
  started: number;
  deadline: number;
};

function key(owner: string) {
  return `emotiona:generation-live:${owner}`;
}

export function readLiveGeneration(owner: string): LiveGeneration | null {
  try {
    const info: unknown = JSON.parse(
      sessionStorage.getItem(key(owner)) ?? "null",
    );
    if (
      info &&
      typeof info === "object" &&
      "id" in info &&
      typeof info.id === "string" &&
      jobIdPattern.test(info.id) &&
      "seconds" in info &&
      isCount(info.seconds, 900) &&
      info.seconds > 0 &&
      "started" in info &&
      isCount(info.started) &&
      "deadline" in info &&
      isCount(info.deadline)
    ) {
      return {
        id: info.id,
        seconds: info.seconds,
        started: info.started,
        deadline: info.deadline,
      };
    }
  } catch {
    // Reconnect is available when this browser permits session storage.
  }
  return null;
}

export function writeLiveGeneration(owner: string, run: LiveGeneration | null) {
  try {
    if (run) sessionStorage.setItem(key(owner), JSON.stringify(run));
    else sessionStorage.removeItem(key(owner));
  } catch {
    // The current page can still observe the job.
  }
}

export type Frame = { time: number; report: GenerationReport };
const maxFrames = 48;
const pollDelay = 400;
const retryDelay = 3000;

export function isWorking(job: GenerationJob | null) {
  return job?.state === "queued" || job?.state === "running";
}

export function useLiveGeneration(
  live: LiveGeneration,
  owner: string,
  onDeadline: (deadline: number) => void,
  onSaved: (run: SavedGenerationRun) => void,
  onMissing: () => void,
) {
  const [job, setJob] = useState<GenerationJob | null>(null);
  const [frames, setFrames] = useState<readonly Frame[]>([]);
  const [saved, setSaved] = useState<SavedGenerationRun | null>(null);
  const [connection, setConnection] = useState<
    "connecting" | "connected" | "reconnecting"
  >("connecting");
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);
  const poll = useRef<AbortController | null>(null);
  const mutation = useRef<AbortController | null>(null);
  const latest = useRef<GenerationReport | null>(null);
  const boundJob = useRef<GenerationJob | null>(null);
  const inputIdentity = useRef<{ digest: string; hash: string } | null>(null);
  const archive = useEffectEvent(onSaved);
  const forget = useEffectEvent(onMissing);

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

    async function update() {
      timer = undefined;
      let delay = pollDelay;
      try {
        let next = await readGenerationJob(live.id, signal);
        if (signal.aborted) return;
        const prior = boundJob.current;
        if (
          prior &&
          (prior.inputDigest !== next.inputDigest ||
            prior.snapshotHash !== next.snapshotHash ||
            prior.cursor > next.cursor ||
            (prior.expiresAt !== null && prior.state !== next.state))
        )
          invalidGeneration();
        if (isWorking(next) && Date.now() >= live.deadline) {
          try {
            next = await changeGenerationJob(live.id, "pause", owner, signal);
          } catch (error) {
            // Completion can race the time limit.
            next = await readGenerationJob(live.id, signal);
            if (isWorking(next)) throw error;
          }
        }
        if (signal.aborted) return;
        boundJob.current = next;
        setJob(next);
        if (!inputIdentity.current) {
          const input = await readGenerationInput(live.id, signal);
          if (signal.aborted) return;
          inputIdentity.current = {
            digest: input.digest,
            hash: generationRunHash(input.data, next),
          };
        }
        const identity = inputIdentity.current;

        let artifact;
        let resultDigest: string | undefined;
        if (next.expiresAt !== null) {
          try {
            artifact = await readGenerationResult(live.id, signal);
            resultDigest = artifact.digest;
          } catch (error) {
            if (!missingGeneration(error)) throw error;
          }
        }
        if (
          !artifact &&
          (!latest.current || latest.current.searched < next.cursor)
        ) {
          artifact = await readGenerationProgress(live.id, signal);
        }
        if (signal.aborted) return;
        if (artifact) {
          const report = jobReport(artifact.data, next, identity.hash);
          const previous = latest.current;
          if (previous && previous.searched > report.searched)
            invalidGeneration();
          if (!previous || previous.searched < report.searched) {
            const time = Date.now() - live.started;
            setFrames((frames) => [
              ...frames.slice(-(maxFrames - 1)),
              { time: Math.max(time, (frames.at(-1)?.time ?? -1) + 1), report },
            ]);
          }
          latest.current = report;
        }
        if (resultDigest) {
          const ref = {
            id: live.id,
            inputDigest: identity.digest,
            resultDigest,
          };
          setSaved(ref);
          archive(ref);
        }
        setConnection("connected");
        if (next.expiresAt !== null) return;
      } catch (error) {
        if (signal.aborted) return;
        if (missingGeneration(error)) {
          forget();
          return;
        }
        setConnection("reconnecting");
        delay = retryDelay;
      }
      timer = window.setTimeout(() => void update(), delay);
    }

    function reconnect() {
      if (timer === undefined) return;
      window.clearTimeout(timer);
      timer = undefined;
      void update();
    }
    void update();
    window.addEventListener("online", reconnect);
    return () => {
      request.abort();
      window.clearTimeout(timer);
      window.removeEventListener("online", reconnect);
    };
  }, [busy, live.id, live.deadline, live.started, owner]);

  async function control(action: "pause" | "resume" | "cancel") {
    if (mutation.current) return;
    const request = new AbortController();
    const { signal } = request;
    mutation.current = request;
    poll.current?.abort();
    setBusy(true);
    setIssue("");
    try {
      const next = await changeGenerationJob(live.id, action, owner, signal);
      if (signal.aborted) return;
      if (action === "resume") onDeadline(Date.now() + live.seconds * 1000);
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

  return { job, frames, saved, connection, issue, busy, control };
}
