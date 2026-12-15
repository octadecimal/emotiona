import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { PlaybackHistory } from "./history";
import type { PlaybackMilestone } from "./Playback";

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
    if (!visible || !guidedMilestone) return;
    const destination =
      guidedMilestone === "divergence"
        ? history.firstDivergence &&
          Math.round(
            (history.firstDivergence.draw +
              (history.lastFill?.draw ?? history.budget)) /
              2,
          )
        : history.lastFill?.draw;
    if (destination === undefined) return;

    const start =
      guidedMilestone === "divergence"
        ? Math.max(0, (history.firstDivergence?.draw ?? 0) - 8_000)
        : Math.max(0, destination - 8_000);
    const started = performance.now();
    let frame = requestAnimationFrame(function advance(now) {
      const progress = reduce ? 1 : Math.min(1, (now - started) / 680);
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

  return {
    cursor,
    active: playing,
    reduce,
    speed,
    setSpeed,
    seek,
    pause: () => setPlaying(false),
    togglePlayback,
  };
}
