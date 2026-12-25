import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { RunKeepError, type HistoryRun } from "./history";

export type KeepRun = (id: string, keep: boolean) => Promise<void>;

export type KeepableRun = Pick<
  HistoryRun,
  "id" | "available" | "bookmarked" | "result" | "expires"
> & { readonly state: string };

export function keepable(run: KeepableRun | null): run is KeepableRun {
  return Boolean(
    run?.available &&
    run.result !== null &&
    !["queued", "running", "paused"].includes(run.state),
  );
}

/** One timer for a whole list; only the lines that read it update. */
export function createRunClock() {
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setInterval> | undefined;
  return (listener: () => void) => {
    listeners.add(listener);
    timer ??= setInterval(() => listeners.forEach((each) => each()), 1000);
    return () => {
      listeners.delete(listener);
      if (listeners.size) return;
      clearInterval(timer);
      timer = undefined;
    };
  };
}

type RunClock = ReturnType<typeof createRunClock>;

/** Refreshes a list when the server may have expired one of its results. */
export function useExpiryRefresh(
  runs: readonly KeepableRun[],
  clockOffset: number | null,
  refresh: () => void,
) {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    const deadlines = runs.flatMap((run) =>
      run.available && !run.bookmarked && run.expires !== null
        ? [run.expires * 1000]
        : [],
    );
    if (!deadlines.length) return;
    const left = Math.min(...deadlines) - (Date.now() + (clockOffset ?? 0));
    let repeat: ReturnType<typeof setInterval> | undefined;
    const first = setTimeout(
      () => {
        latest.current();
        repeat = setInterval(() => latest.current(), 60_000);
      },
      // Longer delays overflow and fire at once.
      Math.min(left > 0 ? left : 60_000, 2 ** 31 - 1),
    );
    return () => {
      clearTimeout(first);
      clearInterval(repeat);
    };
  }, [runs, clockOffset]);
  useEffect(() => {
    const visible = () => {
      if (document.visibilityState === "visible") latest.current();
    };
    document.addEventListener("visibilitychange", visible);
    return () => document.removeEventListener("visibilitychange", visible);
  }, []);
}

const exactTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
const exact = (expires: number) => exactTime.format(expires * 1000);

/** Milliseconds left by the server's clock, or null when it is unknown. */
function timeLeft(expires: number | null, clockOffset: number | null) {
  return expires === null || clockOffset === null
    ? null
    : expires * 1000 - (Date.now() + clockOffset);
}

function count(value: number, unit: string) {
  return `${value} ${unit}${value === 1 ? "" : "s"}`;
}

function countdown(left: number) {
  const hours = Math.floor(left / 3_600_000);
  if (hours >= 1) return `Expires in ${count(hours, "hour")}`;
  const minutes = Math.floor(left / 60_000);
  return `Expires in ${minutes >= 1 ? count(minutes, "minute") : "less than a minute"}`;
}

export function RunExpiryTerm({
  run,
  clock,
  clockOffset,
}: {
  run: KeepableRun & { readonly expires: number };
  clock: RunClock;
  clockOffset: number | null;
}) {
  const passed = useSyncExternalStore(clock, () => {
    const left = timeLeft(run.expires, clockOffset);
    return left !== null && left <= 0;
  });
  return (
    <>
      <dt>{run.bookmarked ? "Expires if released" : "Expires"}</dt>
      <dd>{run.bookmarked && passed ? "At once" : exact(run.expires)}</dd>
    </>
  );
}

/**
 * A result's expiry with Keep or Release. Render it for every row: a message
 * stays after the row can no longer be kept.
 */
export function RunKeep({
  run,
  label,
  clock,
  clockOffset,
  keep,
  onGone,
  load,
}: {
  run: KeepableRun | null;
  label: string;
  clock: RunClock;
  clockOffset: number | null;
  /** Absent when results cannot be kept. */
  keep: KeepRun | undefined;
  /** Reloads the list after the server reports the result gone. */
  onGone: () => void;
  /** Identifies the server response the run came from. */
  load?: number | undefined;
}) {
  const [busy, setBusy] = useState<"Keeping…" | "Releasing…">();
  const [issue, setIssue] = useState<{
    text: string;
    failed: "keep" | "release" | "gone";
  }>();
  // The load during which the server deleted this result.
  const [goneDuring, setGoneDuring] = useState<{ load: typeof load }>();
  const sending = useRef(false);
  const latestLoad = useRef(load);
  latestLoad.current = load;
  const stale = goneDuring !== undefined && goneDuring.load === load;
  const [warning, setWarning] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const shown = keep && !stale && keepable(run) ? run : null;
  const expires = shown?.expires ?? null;
  const time = useSyncExternalStore(clock, () => {
    if (expires === null) return "";
    const left = timeLeft(expires, clockOffset);
    return left === null ? `Expires ${exact(expires)}` : countdown(left);
  });
  const soon = useSyncExternalStore(clock, () => {
    const left = timeLeft(expires, clockOffset);
    return left !== null && left < 3_600_000;
  });

  useLayoutEffect(() => {
    if (warning) cancel.current?.focus();
  }, [warning]);
  const kept = shown?.bookmarked === true;
  const available = run?.available === true;
  useLayoutEffect(() => {
    if (kept || !warning) return;
    restoreFocus.current = true;
    setWarning("");
  }, [kept, warning]);
  useLayoutEffect(() => {
    setIssue((issue) =>
      !issue ||
      issue.failed === "gone" ||
      (available && kept === (issue.failed === "release"))
        ? issue
        : undefined,
    );
  }, [available, kept]);
  // The pressed button was disabled or removed, which drops focus.
  useLayoutEffect(() => {
    if (!restoreFocus.current || busy || warning) return;
    restoreFocus.current = false;
    if (document.activeElement !== document.body) return;
    (
      action.current ??
      root.current?.closest("li")?.querySelector<HTMLElement>("summary")
    )?.focus();
  });

  async function send(kept: boolean, deletes = false) {
    if (!keep || !run || sending.current) return;
    sending.current = true;
    const before = latestLoad.current;
    restoreFocus.current = true;
    setWarning("");
    setIssue(undefined);
    setBusy(kept ? "Keeping…" : "Releasing…");
    try {
      await keep(run.id, kept);
      if (deletes) setGoneDuring({ load: before });
    } catch (error) {
      const said = error instanceof RunKeepError && error.reported;
      if (kept && error instanceof RunKeepError && error.status === 404) {
        setGoneDuring({ load: before });
        if (!said)
          setIssue({
            text: "This result has already expired.",
            failed: "gone",
          });
        onGone();
      } else if (!said) {
        const action = kept ? "keep" : "release";
        setIssue({
          text: `Could not ${action} this result. Try again.`,
          failed: action,
        });
      }
    } finally {
      sending.current = false;
      setBusy(undefined);
    }
  }

  function press() {
    if (!shown) return;
    if (!shown.bookmarked) return void send(true);
    const left = timeLeft(shown.expires, clockOffset);
    if (left !== null && left >= 60_000) return void send(false);
    setIssue(undefined);
    setWarning(
      left === null
        ? "Studio cannot check this result’s deadline. Releasing it may delete it now."
        : left <= 0
          ? "This result is past its 24 hours. Releasing it deletes it now."
          : "This result expires in less than a minute. Releasing it deletes it now.",
    );
  }

  function close() {
    restoreFocus.current = true;
    setWarning("");
  }

  const name =
    busy ?? (shown?.bookmarked ? ("Release" as const) : ("Keep" as const));
  return (
    <div ref={root} className="run-keep-slot">
      {shown && warning ? (
        <div
          className="run-release"
          role="group"
          aria-label={`Release ${label}`}
          data-run-release=""
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            close();
          }}
        >
          <p>{warning}</p>
          <div>
            <button
              ref={cancel}
              type="button"
              className="button button-secondary"
              onClick={close}
            >
              Cancel
            </button>
            <button
              type="button"
              className="button button-danger"
              onClick={() => void send(false, true)}
            >
              Delete result
            </button>
          </div>
        </div>
      ) : shown ? (
        <div className="run-keep">
          {shown.bookmarked ? (
            <span className="run-keep-time">Kept until you release it</span>
          ) : (
            <span
              className={`run-keep-time${soon ? " is-soon" : ""}`}
              title={
                expires === null || clockOffset === null
                  ? undefined
                  : exact(expires)
              }
            >
              {time}
            </span>
          )}
          <button
            ref={action}
            type="button"
            className="button button-secondary"
            aria-label={`${name} ${label}`}
            disabled={busy !== undefined}
            onClick={press}
          >
            {name}
          </button>
        </div>
      ) : null}
      {issue && (
        <p className="run-keep-issue" role="alert">
          {issue.text}
        </p>
      )}
    </div>
  );
}
