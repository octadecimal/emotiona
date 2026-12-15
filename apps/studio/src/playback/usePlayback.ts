import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { PlaybackHistory } from "./history";
import type { PlaybackMilestone } from "./Playback";
import { activateSuccessChime, playSuccessChime } from "./success-chime";

const motionPreference = "(prefers-reduced-motion: reduce)";

function subscribeMotion(update: () => void) {
  const query = window.matchMedia?.(motionPreference);
  query?.addEventListener("change", update);
  return () => query?.removeEventListener("change", update);
}

function reducedMotion() {
  return window.matchMedia?.(motionPreference).matches ?? false;
}

export function usePlayback(
  history: PlaybackHistory,
  initialDraw: number | undefined,
  visible: boolean,
  guidedMilestone?: PlaybackMilestone,
) {
  const reduce = useSyncExternalStore(
    subscribeMotion,
    reducedMotion,
    () => true,
  );
  const [cursor, setCursor] = useState(initialDraw ?? 0);
  const [playing, setPlaying] = useState(
    () => initialDraw === undefined && !reduce && history.budget > 0,
  );
  const [speed, setSpeed] = useState(1);
  const cursorRef = useRef(initialDraw ?? 0);

  useEffect(() => {
    if (reduce) setPlaying(false);
  }, [reduce]);

  useEffect(() => {
    if (!visible || typeof document === "undefined") return;
    if (navigator.userActivation?.hasBeenActive) activateSuccessChime();
    const unlockFromGesture = (event: Event) => {
      if (event.isTrusted) activateSuccessChime();
    };
    document.addEventListener("click", unlockFromGesture, true);
    document.addEventListener("keydown", unlockFromGesture, true);
    return () => {
      document.removeEventListener("click", unlockFromGesture, true);
      document.removeEventListener("keydown", unlockFromGesture, true);
    };
  }, [visible]);

  useEffect(() => {
    if (!visible || !playing) return;

    let frame = 0;
    let previousTime: number | undefined;
    let holdUntil = 0;
    let position = cursorRef.current;
    const drawsPerMs = Math.max(1 / 260, history.budget / 24_000);
    const events = Array.from(
      new Set(history.events.map((event) => event.draw)),
    );
    let event = events.findIndex((draw) => draw > position);

    function advance(time: number) {
      const elapsed = Math.min(80, time - (previousTime ?? time));
      previousTime = time;
      if (time >= holdUntil) {
        const trailing = history.lastFill && position >= history.lastFill.draw;
        position = Math.min(
          history.budget,
          position + elapsed * speed * drawsPerMs * (trailing ? 7 : 1),
        );
        const next = events[event];
        if (next !== undefined && position >= next) {
          position = next;
          holdUntil = time + 520 / speed;
          if (
            history.events.some(
              (item) =>
                item.draw === next &&
                (item.kind === "bucket-fill" || item.kind === "pool-fill"),
            )
          ) {
            playSuccessChime();
          }
          event++;
        }
        const draw = Math.floor(position);
        if (draw !== cursorRef.current) {
          cursorRef.current = draw;
          setCursor(draw);
        }
        if (draw === history.budget) {
          setPlaying(false);
          return;
        }
      }
      frame = requestAnimationFrame(advance);
    }

    frame = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(frame);
  }, [playing, history, speed, visible]);

  useEffect(() => {
    if (!visible || guidedMilestone === undefined) return;
    const destination =
      guidedMilestone === "fill"
        ? history.lastFill?.draw
        : Math.min(history.budget, guidedMilestone);
    if (destination === undefined) return;

    const start = Math.max(0, destination - 8_000);
    const started = performance.now();
    let frame = requestAnimationFrame(function advance(now) {
      const progress =
        reduce || guidedMilestone !== "fill"
          ? 1
          : Math.min(1, (now - started) / 680);
      const draw = Math.round(start + (destination - start) * progress);
      cursorRef.current = draw;
      setCursor(draw);
      if (progress < 1) frame = requestAnimationFrame(advance);
    });
    return () => cancelAnimationFrame(frame);
  }, [guidedMilestone, history, reduce, visible]);

  function seek(draw: number) {
    setPlaying(false);
    cursorRef.current = draw;
    setCursor(draw);
  }

  function togglePlayback() {
    if (cursor === history.budget) seek(0);
    setPlaying(!playing);
  }

  const pause = useCallback(() => {
    setPlaying(false);
    return cursorRef.current;
  }, []);

  return {
    cursor,
    active: playing,
    reduce,
    speed,
    setSpeed,
    seek,
    pause,
    togglePlayback,
  };
}
