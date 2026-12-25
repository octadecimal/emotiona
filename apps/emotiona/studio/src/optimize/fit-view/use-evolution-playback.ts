import { useEffect, useRef, useState } from "react";
import { unlockAudio } from "../../preferences/sound-engine";
import { toggleStageSoundCategory } from "../../preferences/store";
import { subscribeTourEvent } from "../../stage-kit/signals";
import {
  EVOLUTION_SPEEDS,
  playBreakthroughChime,
  playHoldoutVerifiedChime,
  playTargetReachedChime,
  stepDurationMs,
} from "../evolution-timeline";
import type { EvolutionSpeed, EvolutionTimeline } from "../evolution-timeline";
import type { GeneticState } from "../../fit/fit-session";
import type { GeneticReportState } from "./policy";

export function useEvolutionPlayback({
  geneticState,
  timeline,
  maxAvailableGen,
  isLattice,
  reducedMotion,
  chimesEnabled,
}: {
  geneticState: GeneticState;
  timeline: EvolutionTimeline;
  maxAvailableGen: number;
  isLattice: boolean;
  reducedMotion: boolean;
  chimesEnabled: boolean;
}) {
  const [playing, setPlaying] = useState(false);
  const [speedIndex, setSpeedIndex] = useState(1); // default 1×
  const [playCursor, setPlayCursor] = useState(0);
  const [blend, setBlend] = useState(1);
  const speed: EvolutionSpeed = EVOLUTION_SPEEDS[speedIndex] ?? 1;

  // Auto-start playback when a GA run begins; chime once when holdout verifies
  const prevGeneticKindRef = useRef<GeneticState["kind"]>(geneticState.kind);
  const lastReportRef = useRef<GeneticReportState["comparison"] | null>(null);
  const lastChimingGenRef = useRef<number>(-1);

  useEffect(() => {
    const prev = prevGeneticKindRef.current;
    prevGeneticKindRef.current = geneticState.kind;
    if (geneticState.kind === "running" && prev !== "running") {
      setPlayCursor(0);
      setBlend(1);
      lastChimingGenRef.current = -1;
      if (reducedMotion || !Number.isFinite(speed)) {
        setPlaying(false);
      } else {
        setPlaying(true);
      }
    } else if (
      geneticState.kind === "report" &&
      (prev !== "report" || geneticState.comparison !== lastReportRef.current)
    ) {
      // Undo restores a completed comparison without replaying its animation or chime.
      if (prev !== "running" || reducedMotion || !Number.isFinite(speed)) {
        setPlayCursor(maxAvailableGen);
        setBlend(1);
        setPlaying(false);
      }
      if (geneticState.comparison === lastReportRef.current) return;
      lastReportRef.current = geneticState.comparison;
      const report = geneticState.comparison.report;
      if (
        report.stopReason === "target-reached" &&
        (report.holdoutVerified || report.method === "exact")
      ) {
        playTargetReachedChime(chimesEnabled);
      } else if (report.holdoutVerified) {
        playHoldoutVerifiedChime(chimesEnabled);
      }
    } else if (
      geneticState.kind === "idle" ||
      geneticState.kind === "cancelled" ||
      geneticState.kind === "stale"
    ) {
      setPlaying(false);
      setPlayCursor(0);
      setBlend(1);
    }
  }, [chimesEnabled, geneticState, maxAvailableGen, reducedMotion, speed]);

  // If reduced motion or Max speed, snap cursor to newest generation as it streams in
  useEffect(() => {
    if (
      (reducedMotion || !Number.isFinite(speed)) &&
      (geneticState.kind === "running" || geneticState.kind === "report") &&
      maxAvailableGen > playCursor
    ) {
      setPlayCursor(maxAvailableGen);
      setBlend(1);
    }
  }, [geneticState.kind, maxAvailableGen, playCursor, reducedMotion, speed]);

  // Replay evolution playback from generation 0 when requested by guided tours
  useEffect(() => {
    if (isLattice || reducedMotion || maxAvailableGen <= 0) return;
    return subscribeTourEvent((event) => {
      if (event.type !== "optimize:replay") return;
      lastChimingGenRef.current = -1;
      if (!Number.isFinite(speed)) {
        setSpeedIndex(1);
      }
      setPlayCursor(0);
      setBlend(0);
      setPlaying(true);
    });
  }, [isLattice, maxAvailableGen, reducedMotion, speed]);

  // RAF playback loop advancing through streamed generations smoothly
  useEffect(() => {
    if (!playing || isLattice) return;
    if (reducedMotion || !Number.isFinite(speed)) {
      setPlayCursor(maxAvailableGen);
      setBlend(1);
      if (geneticState.kind === "report") setPlaying(false);
      return;
    }
    if (playCursor >= maxAvailableGen) {
      setBlend(1);
      if (geneticState.kind === "report") setPlaying(false);
      return;
    }
    const duration = stepDurationMs(speed);
    let rafId = 0;
    let startedAt: number | null = null;
    const step = (now: number) => {
      if (startedAt === null) startedAt = now;
      const elapsed = now - startedAt;
      const progress = Math.min(1, elapsed / Math.max(1, duration));
      setBlend(progress);
      if (progress >= 1) {
        const nextGen = Math.min(maxAvailableGen, playCursor + 1);
        const frame = timeline.frames.find((f) => f.generation === nextGen);
        if (frame?.isBreakthrough && nextGen !== lastChimingGenRef.current) {
          lastChimingGenRef.current = nextGen;
          playBreakthroughChime(frame.breakthroughIndex, chimesEnabled);
        }
        setPlayCursor(nextGen);
        setBlend(0);
        return;
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [
    chimesEnabled,
    geneticState.kind,
    isLattice,
    maxAvailableGen,
    playCursor,
    playing,
    reducedMotion,
    speed,
    timeline.frames,
  ]);

  const handleToggleChimes = () => {
    const next = toggleStageSoundCategory("optimization");
    if (next) {
      unlockAudio();
      playBreakthroughChime(3, true);
    }
  };

  const handlePlayToggle = () => {
    if (maxAvailableGen === 0) return;
    if (playCursor >= maxAvailableGen && !playing) {
      if (chimesEnabled) unlockAudio();
      setPlayCursor(0);
      setBlend(0);
      setPlaying(true);
      return;
    }
    if (!playing && chimesEnabled) unlockAudio();
    setPlaying((prev) => !prev);
  };

  const handleCycleSpeed = () => {
    setSpeedIndex((prev) => (prev + 1) % EVOLUTION_SPEEDS.length);
  };

  return {
    playing,
    setPlaying,
    playCursor,
    setPlayCursor,
    blend,
    setBlend,
    speed,
    handleToggleChimes,
    handlePlayToggle,
    handleCycleSpeed,
  };
}
