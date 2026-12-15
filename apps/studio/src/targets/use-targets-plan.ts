import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { PayoutPlanRequest } from "./payout-draft";
import type { PayoutEditPhase } from "./payout-dialog";
import type { createServiceClient, Plan } from "./service";

type Client = ReturnType<typeof createServiceClient>;
type PlanOutcome = { plan: Plan } | { error: unknown };

interface PlanJob {
  readonly request: PayoutPlanRequest;
  readonly client: Client;
  readonly controller: AbortController;
  timer: number | null;
  started: boolean;
}

function stop(job: PlanJob | null) {
  if (!job) return;
  if (job.timer !== null) window.clearTimeout(job.timer);
  job.controller.abort();
}

const coalesceMs = 100;

export function useTargetsPlan(
  request: PayoutPlanRequest | null,
  client: Client,
  phase: PayoutEditPhase,
) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{
    job: PlanJob;
    outcome: PlanOutcome;
  } | null>(null);
  const active = useRef<PlanJob | null>(null);
  const key = request?.key ?? null;

  function start(job: PlanJob) {
    if (job !== active.current || job.started) return;
    if (job.timer !== null) window.clearTimeout(job.timer);
    job.timer = null;
    job.started = true;
    function complete(outcome: PlanOutcome) {
      if (job === active.current) setResult({ job, outcome });
    }
    void job.client.plan(job.request.spec, job.controller.signal).then(
      (plan) => complete({ plan }),
      (error: unknown) => complete({ error }),
    );
  }

  const schedule = useEffectEvent(() => {
    if (!request) return;
    const job: PlanJob = {
      request,
      client,
      controller: new AbortController(),
      timer: null,
      started: false,
    };
    active.current = job;
    if (phase === "editing") {
      job.timer = window.setTimeout(() => start(job), coalesceMs);
    } else {
      start(job);
    }
  });

  useLayoutEffect(() => {
    schedule();
    return () => {
      stop(active.current);
      active.current = null;
    };
  }, [client, key, revision]);

  useLayoutEffect(() => {
    if (phase === "settled" && active.current) start(active.current);
  }, [phase]);

  function invalidate(nextKey: string | null, force = false) {
    const job = active.current;
    if (!force && nextKey === job?.request.key) return;
    if (!force && !job) return;
    active.current = null;
    stop(job);
    setResult(null);
    // A series of edits in one React update can return to the same key.
    setRevision((previous) => previous + 1);
  }

  const current =
    result?.job.request.key === key && result.job.client === client
      ? result
      : null;

  return {
    outcome: current?.outcome,
    pending: request !== null && current === null,
    invalidate,
    isCurrent: () => current !== null && current.job === active.current,
  };
}
