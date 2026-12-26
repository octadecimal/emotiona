import { panelClassName, PanelBody, PanelHeader } from "@slotbench/ui/panel";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { payoutRange } from "../../runs/report";
import type { GenerationReport } from "../../runs/report";
import { recentSeedActivity } from "../discovery-timeline";
import type { SeedActivityEntry, SeedTimeline } from "../discovery-timeline";
import { pageSize, vesselShade } from "./format";
import { Pages } from "./pool";

export function Shortfalls({
  items,
}: {
  items: GenerationReport["shortfalls"];
}) {
  const [page, setPage] = useState(0);
  const count = Math.ceil(items.length / pageSize);
  const position = Math.min(page, Math.max(0, count - 1));
  if (!items.length) return null;
  return (
    <details className="generation-inspector">
      <summary>View diversity shortfalls</summary>
      <ul className="generation-details">
        {items
          .slice(position * pageSize, (position + 1) * pageSize)
          .map(({ scope, lower, upper, required, actual }) => (
            <li key={`${scope}-${lower}-${upper}`}>
              <strong>{payoutRange(lower, upper)}</strong> ·{" "}
              {scope === "whole-range" ? "whole range" : scope}
              <small>
                {(
                  [
                    ["distinctSeeds", "seeds"],
                    ["grids", "grids"],
                    ["patterns", "patterns"],
                    ["experiences", "experiences"],
                  ] as const
                )
                  .filter(([key]) => actual[key] < required[key])
                  .map(
                    ([key, label]) =>
                      `${actual[key].toLocaleString()} / ${required[key].toLocaleString()} ${label}`,
                  )
                  .join(" · ")}
              </small>
            </li>
          ))}
      </ul>
      <Pages page={position} count={count} onPage={setPage} />
    </details>
  );
}

const matrixSlots = Array.from({ length: 48 }, (_, index) => index);

function payoutGroupColor(
  payout: bigint | null,
  groups: GenerationReport["groups"],
): string {
  const matched = groups.find((group) =>
    group.buckets.some((bucket) => bucket.payout === payout),
  );
  return vesselShade(matched);
}

export function SeedDecisionMatrix({
  isIdle,
  displayReport,
  timeline,
  activeTimelineDraw,
  groups,
  runKey,
  reduced,
}: {
  isIdle: boolean;
  displayReport: GenerationReport | undefined;
  timeline: SeedTimeline | null;
  activeTimelineDraw: number | null;
  groups: GenerationReport["groups"];
  runKey: string | number;
  reduced: boolean;
}) {
  const [lockedIndex, setLockedIndex] = useState<number | null>(null);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [announcedText, setAnnouncedText] = useState("");
  const cellRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    setLockedIndex(null);
    setHoveredIndex(null);
    setFocusedIndex(0);
    setAnnouncedText("");
  }, [runKey]);

  const entries = useMemo<readonly SeedActivityEntry[]>(() => {
    if (isIdle || !displayReport || displayReport.searched <= 0) return [];
    return recentSeedActivity(displayReport, timeline, activeTimelineDraw, 48);
  }, [activeTimelineDraw, displayReport, isIdle, timeline]);

  const activeEntries = entries.length > 0;
  const keptWindow = entries.filter((entry) => entry.kept).length;
  const discWindow = entries.length - keptWindow;
  const safeFocusIndex = activeEntries
    ? Math.min(focusedIndex, entries.length - 1)
    : 0;
  const rovingIndex =
    lockedIndex !== null && lockedIndex < entries.length
      ? lockedIndex
      : safeFocusIndex;
  const shownIndex =
    lockedIndex !== null && lockedIndex < entries.length
      ? lockedIndex
      : hoveredIndex !== null && hoveredIndex < entries.length
        ? hoveredIndex
        : 0;
  const shownEntry = activeEntries ? entries[shownIndex] : undefined;

  const searched = !isIdle && displayReport ? displayReport.searched : 0;
  const keptPct =
    searched > 0 && displayReport
      ? Math.min(100, Math.max(0, (displayReport.retained / searched) * 100))
      : 0;
  const discPct = searched > 0 ? Math.max(0, 100 - keptPct) : 0;
  const windowSat = entries.filter((entry) => entry.kind === "sat").length;
  const windowOther = entries.filter((entry) => entry.kind === "other").length;
  const windowDisc = windowSat + windowOther;
  const satPct =
    searched <= 0
      ? 0
      : windowDisc > 0
        ? discPct * (windowSat / windowDisc)
        : displayReport?.groups.some((group) => group.saturated)
          ? discPct
          : 0;
  const otherPct = searched <= 0 ? 0 : Math.max(0, discPct - satPct);

  function moveFocus(nextIndex: number) {
    if (!activeEntries) return;
    const clamped = Math.max(0, Math.min(entries.length - 1, nextIndex));
    setFocusedIndex(clamped);
    setHoveredIndex(clamped);
    cellRefs.current[clamped]?.focus();
  }

  return (
    <section
      className={panelClassName({
        className: `generation-stream${isIdle || !activeEntries ? " generation-idle-stage" : ""}${reduced ? " generation-reduced" : ""}`,
      })}
      aria-label="Live seed decision matrix"
    >
      <PanelHeader>
        <h2 className="ui-heading">Seed stream</h2>
        <span
          className="ui-label"
          title={`${keptWindow} kept · ${discWindow} discarded`}
        >
          {activeEntries ? "last 48 draws" : "Standby"}
        </span>
      </PanelHeader>
      <PanelBody>
        <div
          className="generation-matrix-grid"
          role="group"
          aria-label="Latest 48 seed decisions"
        >
          {!activeEntries
            ? matrixSlots.map((slot) => (
                <button
                  key={slot}
                  type="button"
                  className="generation-s-cell"
                  style={{ animationDelay: `${(slot % 12) * 90}ms` }}
                  disabled
                  aria-label="Standby cell"
                />
              ))
            : matrixSlots.map((slot) => {
                const entry = entries[slot];
                if (!entry) {
                  return (
                    <button
                      key={slot}
                      type="button"
                      className="generation-s-cell"
                      disabled
                      aria-label="Empty decision cell"
                    />
                  );
                }
                const pipColor = payoutGroupColor(entry.payout, groups);
                const isSelected = lockedIndex === slot;
                const isNewest = slot === 0;
                const cellTitle = `Draw #${entry.draw.toLocaleString()}${entry.seedTag ? ` · ${entry.seedTag}` : ""} · ${entry.payoutLabel} · ${entry.reasonLabel}`;
                return (
                  <button
                    key={slot}
                    ref={(node) => {
                      cellRefs.current[slot] = node;
                    }}
                    type="button"
                    className={`generation-s-cell is-${entry.kind}${isNewest ? " is-newest" : ""}${isSelected ? " is-sel" : ""}`}
                    style={{ "--pip": pipColor } as CSSProperties}
                    tabIndex={slot === rovingIndex ? 0 : -1}
                    aria-pressed={isSelected}
                    aria-label={cellTitle}
                    title={cellTitle}
                    onMouseEnter={() => setHoveredIndex(slot)}
                    onMouseLeave={() =>
                      setHoveredIndex((prev) => (prev === slot ? null : prev))
                    }
                    onFocus={() => {
                      setFocusedIndex(slot);
                      setHoveredIndex(slot);
                    }}
                    onClick={() => {
                      const nextLock = lockedIndex === slot ? null : slot;
                      setLockedIndex(nextLock);
                      setFocusedIndex(slot);
                      setAnnouncedText(cellTitle);
                    }}
                    onKeyDown={(event) => {
                      const cols = window.matchMedia("(max-width: 640px)")
                        .matches
                        ? 8
                        : 16;
                      if (event.key === "ArrowRight") {
                        event.preventDefault();
                        moveFocus(slot + 1);
                      } else if (event.key === "ArrowLeft") {
                        event.preventDefault();
                        moveFocus(slot - 1);
                      } else if (event.key === "ArrowDown") {
                        event.preventDefault();
                        moveFocus(slot + cols);
                      } else if (event.key === "ArrowUp") {
                        event.preventDefault();
                        moveFocus(slot - cols);
                      } else if (event.key === "Home") {
                        event.preventDefault();
                        moveFocus(0);
                      } else if (event.key === "End") {
                        event.preventDefault();
                        moveFocus(entries.length - 1);
                      }
                    }}
                  />
                );
              })}
        </div>

        <div className="generation-legend ui-label">
          <span>
            <i className="ui-swatch" />
            kept, by bucket
          </span>
          <span>
            <i className="ui-swatch" />
            discarded{windowOther === 0 ? " (bucket full)" : ""}
          </span>
        </div>
      </PanelBody>
      {shownEntry && (lockedIndex !== null || hoveredIndex !== null) && (
        <div className="generation-seed-ticker">
          <>
            <span className="generation-s-meta">
              Draw <b>#{shownEntry.draw.toLocaleString()}</b>
              {shownEntry.seedTag && (
                <>
                  {" · "}
                  <code>{shownEntry.seedTag}</code>
                </>
              )}
              {" · "}
              <b>{shownEntry.payoutLabel}</b>
            </span>
            <span
              className={`generation-s-badge ${shownEntry.kept ? "is-kept" : "is-disc"}`}
            >
              {shownEntry.reasonLabel}
            </span>
          </>
        </div>
      )}
      <span className="studio-preview-sr-only" aria-live="polite">
        {announcedText}
      </span>

      <div className="studio-preview-sr-only">
        <div className="generation-split-labels">
          <span>
            <b className="generation-green">
              {searched > 0 ? `${keptPct.toFixed(1)}%` : "—"}
            </b>{" "}
            kept
          </span>
          <span>
            <b className="generation-gold">
              {searched > 0 ? `${satPct.toFixed(1)}%` : "—"}
            </b>{" "}
            saturated
          </span>
          <span>
            <b>{searched > 0 ? `${otherPct.toFixed(1)}%` : "—"}</b> outside
            quota
          </span>
        </div>
      </div>
    </section>
  );
}
