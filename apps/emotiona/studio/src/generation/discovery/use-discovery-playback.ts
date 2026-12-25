import { useEffect, useMemo, useRef, useState } from "react";
import { useReducedMotion } from "../../preferences/motion";
import {
  toggleStageSoundCategory,
  usePreference,
} from "../../preferences/store";
import { subscribeTourEvent } from "../../stage-kit/signals";
import { buildSeedTimeline, reportAtDraw } from "../discovery-timeline";
import type { Frame } from "../live-run";
import { activateSuccessChime, playBucketChime } from "../success-chime";
import type { CommandBarVcr } from "./command-strip";

const chimeFrequencies = [523, 587, 659, 784, 880, 988] as const;
const milestoneHoldMs = 460;
const fastGraceMs = 1500;

export const playbackSpeeds = [
  { label: "0.5×", durationMs: 24_000 },
  { label: "1×", durationMs: 14_500 },
  { label: "2×", durationMs: 7_200 },
  { label: "4×", durationMs: 3_600 },
  { label: "Max", durationMs: 0 },
] as const;

export function useDiscoveryPlayback({
  frames,
  runId,
  autoPlay,
  liveRunning,
}: {
  frames: readonly Frame[];
  runId: string | undefined;
  autoPlay: boolean;
  liveRunning: boolean;
}) {
  const first = frames[0];
  const latest = frames.at(-1);
  const timeline = useMemo(
    () => (latest ? buildSeedTimeline(latest.report) : null),
    [latest],
  );

  const [frameCursor, setFrameCursor] = useState<number | null>(null);
  const [timelineDraw, setTimelineDraw] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speedIdx, setSpeedIdx] = useState(1); // 1× (14.5s)
  const sound = usePreference(
    (p) =>
      p.sound.enabled && p.sound.volume > 0 && p.sound.categories.generation,
  );
  const [streakIds, setStreakIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const completedRef = useRef<Set<string>>(new Set());
  const allowChimeRef = useRef(false);
  const wasFollowingLiveRef = useRef(false);
  const startedAtRef = useRef<number>(performance.now());
  const autoPlayedRef = useRef<string | null>(null);
  const pendingReplayRef = useRef(false);
  const streamedMidRunRef = useRef(false);
  const holdUntilRef = useRef(0);
  const reduced = useReducedMotion();

  const speed = playbackSpeeds[speedIdx] ?? playbackSpeeds[1];
  const end = latest?.time ?? 0;
  const isIdle = !first || !latest;

  // Track run transitions for fast-job grace choreography.
  useEffect(() => {
    startedAtRef.current = performance.now();
    streamedMidRunRef.current = false;
    holdUntilRef.current = 0;
    setStreakIds(new Set());
    setTimelineDraw(null);
    setFrameCursor(null);
    setPlaying(false);
  }, [runId]);

  useEffect(() => {
    if (liveRunning && latest && latest.report.searched > 0 && !timeline) {
      if (performance.now() - startedAtRef.current > fastGraceMs) {
        streamedMidRunRef.current = true;
      }
    }
  }, [liveRunning, latest, timeline]);

  // Auto-start 14.5s choreographed show when a fast run completes with outcomes.
  useEffect(() => {
    const key = runId ?? latest?.report.runHash ?? null;
    if (
      !timeline ||
      !autoPlay ||
      reduced ||
      speed.durationMs === 0 ||
      timeline.searched <= 0 ||
      key === null ||
      autoPlayedRef.current === key
    ) {
      return;
    }
    autoPlayedRef.current = key;
    if (
      !streamedMidRunRef.current &&
      (frames.length <= 2 ||
        performance.now() - startedAtRef.current <= fastGraceMs)
    ) {
      holdUntilRef.current = 0;
      setStreakIds(new Set());
      setTimelineDraw(0);
      setPlaying(true);
    }
  }, [
    autoPlay,
    frames.length,
    latest?.report.runHash,
    reduced,
    runId,
    speed.durationMs,
    timeline,
  ]);

  // Allow the guided tour to start or restart the choreographed discovery replay,
  // buffering the request if it arrives before the outcome timeline is ready.
  useEffect(() => {
    if (reduced) {
      pendingReplayRef.current = false;
      return;
    }
    const startReplay = () => {
      if (!timeline || timeline.searched <= 0) return false;
      pendingReplayRef.current = false;
      holdUntilRef.current = 0;
      setStreakIds(new Set());
      if (speed.durationMs === 0) {
        setSpeedIdx(1);
      }
      setTimelineDraw(0);
      setPlaying(true);
      return true;
    };
    if (pendingReplayRef.current) {
      startReplay();
    }
    return subscribeTourEvent((event) => {
      if (event.type !== "generate:replay") return;
      if (!startReplay()) {
        pendingReplayRef.current = true;
      }
    });
  }, [reduced, speed.durationMs, timeline]);

  // Snap to end immediately if reduced motion turns on during playback.
  useEffect(() => {
    if (!reduced) return;
    setPlaying(false);
    setStreakIds(new Set());
    if (timeline) setTimelineDraw(timeline.searched);
  }, [reduced, timeline]);

  // RAF loop for choreographed SeedTimeline playback (10-20s show).
  const activeTimelineDraw = timeline
    ? Math.max(
        0,
        Math.min(timeline.searched, timelineDraw ?? timeline.searched),
      )
    : null;
  const timelineAdvancing =
    Boolean(timeline) &&
    playing &&
    !reduced &&
    speed.durationMs > 0 &&
    activeTimelineDraw !== null &&
    activeTimelineDraw < (timeline?.searched ?? 0);

  useEffect(() => {
    if (!timelineAdvancing || !timeline) return;
    let rafId = 0;
    let lastT = performance.now();
    let currentDraw = activeTimelineDraw ?? 0;

    const tick = (now: number) => {
      const dt = Math.min(80, Math.max(0, now - lastT));
      lastT = now;
      if (now >= holdUntilRef.current) {
        setStreakIds((prev) => (prev.size > 0 ? new Set() : prev));
        const step = (timeline.searched / speed.durationMs) * dt;
        const prev = currentDraw;
        let next = Math.min(timeline.searched, prev + step);
        const hit = timeline.fillMilestones.find(
          (milestone) => prev < milestone.draw && next >= milestone.draw,
        );
        if (hit) {
          next = hit.draw;
          holdUntilRef.current = now + milestoneHoldMs;
          setStreakIds(new Set(hit.groupIds));
          if (sound) {
            hit.groupIds.forEach((groupId, idx) => {
              const groupIdx = Math.max(
                0,
                timeline.groups.findIndex((g) => g.id === groupId),
              );
              const freq =
                chimeFrequencies[groupIdx % chimeFrequencies.length] ?? 523;
              playBucketChime(freq, idx * 0.08);
            });
          }
        }
        if (sound && timeline.fillMilestones !== timeline.quotaMilestones) {
          const hitSet = hit ? new Set(hit.groupIds) : null;
          let quotaOffset = 0;
          for (const milestone of timeline.quotaMilestones) {
            if (prev < milestone.draw && next >= milestone.draw) {
              for (const groupId of milestone.groupIds) {
                if (hitSet?.has(groupId)) continue;
                const groupIdx = Math.max(
                  0,
                  timeline.groups.findIndex((g) => g.id === groupId),
                );
                const freq =
                  chimeFrequencies[groupIdx % chimeFrequencies.length] ?? 523;
                playBucketChime(freq, quotaOffset * 0.06, {
                  gain: 0.042,
                  duration: 0.26,
                });
                quotaOffset += 1;
              }
            }
          }
        }
        currentDraw = next;
        setTimelineDraw(next);
        if (next >= timeline.searched) {
          setPlaying(false);
          return;
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [sound, speed.durationMs, timeline, timelineAdvancing]);

  // Frame-based playback fallback when outcomes timeline is unavailable.
  const frameAdvancing =
    !timeline && playing && frameCursor !== null && frameCursor < end;
  const followingLive = liveRunning && frameCursor === null && !timeline;

  useEffect(() => {
    if (!frameAdvancing) return;
    let last = performance.now();
    const rateFactor =
      speed.durationMs === 0 ? 10 : Math.max(0.5, 14_500 / speed.durationMs);
    const timer = window.setInterval(
      () => {
        const now = performance.now();
        const delta = (now - last) * rateFactor;
        last = now;
        allowChimeRef.current = true;
        setFrameCursor((previous) => {
          const next = Math.min(end, (previous ?? 0) + delta);
          if (next >= end) setPlaying(false);
          return next;
        });
      },
      reduced ? 500 : 100,
    );
    return () => window.clearInterval(timer);
  }, [end, frameAdvancing, reduced, speed.durationMs]);

  const time =
    first && latest
      ? Math.min(end, Math.max(first.time, frameCursor ?? end))
      : 0;
  const after = frames.findIndex((sample) => sample.time > time);
  const frameShown =
    first && latest
      ? after === -1
        ? latest
        : (frames[after - 1] ?? first)
      : undefined;

  const displayReport = useMemo(() => {
    if (timeline && latest && activeTimelineDraw !== null) {
      return reportAtDraw(latest.report, timeline, activeTimelineDraw);
    }
    return frameShown?.report;
  }, [activeTimelineDraw, frameShown?.report, latest, timeline]);

  // Frame-mode chimes (streaming /progress or frame-only unit tests).
  useEffect(() => {
    if (timeline || !frameShown) return;
    const canChime =
      sound &&
      (allowChimeRef.current || (followingLive && wasFollowingLiveRef.current));
    allowChimeRef.current = false;
    wasFollowingLiveRef.current = followingLive;
    const nextDone = new Set<string>();
    frameShown.report.groups.forEach((item, index) => {
      const fill =
        item.minimum === 0
          ? item.covered / Math.max(1, item.buckets.length)
          : item.retained / item.minimum;
      if (fill >= 1) {
        nextDone.add(item.id);
        if (canChime && !completedRef.current.has(item.id)) {
          playBucketChime(
            chimeFrequencies[index % chimeFrequencies.length] ?? 523,
          );
        }
      }
    });
    completedRef.current = nextDone;
  }, [followingLive, frameShown, sound, timeline]);

  const isTimelinePlaying = timelineAdvancing;
  const activeMotion = followingLive || isTimelinePlaying || frameAdvancing;
  const atEnd = timeline
    ? activeTimelineDraw !== null && activeTimelineDraw >= timeline.searched
    : time >= end;
  const isTerminalVisual = !isIdle && !liveRunning && atEnd && !playing;
  const isPausedMidRun = !isIdle && !activeMotion && !isTerminalVisual;
  const canPlayback = Boolean(
    timeline ? timeline.searched > 0 : first && latest && first !== latest,
  );
  const isScrubbedBack = liveRunning && frameCursor !== null;

  function toggleChimes() {
    const next = toggleStageSoundCategory("generation");
    if (next) activateSuccessChime();
  }

  function handleRewind() {
    holdUntilRef.current = 0;
    setStreakIds(new Set());
    if (timeline) {
      setPlaying(false);
      setTimelineDraw(0);
    } else if (first) {
      setPlaying(false);
      setFrameCursor(first.time);
    }
  }

  function handleJumpEnd() {
    holdUntilRef.current = 0;
    setStreakIds(new Set());
    setPlaying(false);
    if (timeline) {
      setTimelineDraw(timeline.searched);
    } else if (liveRunning) {
      setFrameCursor(null);
    } else {
      setFrameCursor(end);
    }
  }

  function handleCycleSpeed() {
    const nextIdx = (speedIdx + 1) % playbackSpeeds.length;
    setSpeedIdx(nextIdx);
    if (playbackSpeeds[nextIdx]?.durationMs === 0) {
      handleJumpEnd();
    }
  }

  function handleTogglePlay() {
    if (isIdle) return;
    if (timeline) {
      if (playing) {
        setPlaying(false);
      } else {
        if (sound) activateSuccessChime();
        if (
          activeTimelineDraw !== null &&
          activeTimelineDraw >= timeline.searched
        ) {
          setTimelineDraw(0);
        }
        holdUntilRef.current = 0;
        setStreakIds(new Set());
        if (speed.durationMs === 0) {
          setSpeedIdx(1);
        }
        setPlaying(true);
      }
      return;
    }
    if (frameAdvancing) {
      setPlaying(false);
    } else if (followingLive) {
      setFrameCursor(end);
      setPlaying(false);
    } else if (atEnd) {
      if (liveRunning) {
        setFrameCursor(null);
        setPlaying(false);
      } else if (first) {
        if (sound) activateSuccessChime();
        setFrameCursor(first.time);
        setPlaying(true);
      }
    } else {
      if (sound) activateSuccessChime();
      setPlaying(true);
    }
  }

  const vcrControls: CommandBarVcr | undefined = !isIdle
    ? {
        playing: activeMotion,
        atEnd,
        canPlayback,
        speedLabel: speed.label,
        sound,
        isLiveStreaming: liveRunning && !timeline,
        isScrubbedBack,
        onRewind: handleRewind,
        onTogglePlay: handleTogglePlay,
        onCycleSpeed: handleCycleSpeed,
        onJumpEnd: handleJumpEnd,
        onToggleChimes: toggleChimes,
      }
    : undefined;

  return {
    first,
    latest,
    timeline,
    isIdle,
    end,
    speed,
    reduced,
    streakIds,
    activeTimelineDraw,
    time,
    displayReport,
    followingLive,
    activeMotion,
    isTerminalVisual,
    isPausedMidRun,
    canPlayback,
    vcrControls,
    holdUntilRef,
    setPlaying,
    setStreakIds,
    setTimelineDraw,
    setFrameCursor,
  };
}
