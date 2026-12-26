import { buttonClassName, Button } from "@slotbench/ui/button";
import { useSyncExternalStore, type ReactNode } from "react";
import { ChatIcon } from "../chat/panel/icons";
import type { ChatSurface } from "../chat/panel/surface";
import { useStudioValue } from "../model/draft";
import { SkylineArt } from "../skyline-art";
import type { StudioSource } from "../model/registry";
import { StrokeIcon } from "../stage-kit/icons";
import { SymbolGlyph } from "../stage-kit/symbol-glyph";
import { startingPointCopy } from "./starting-point-copy";
import "./home.css";

/** Matches the phone rules in home.css. */
const homePhoneQuery = "(max-width: 760px)";

function watchHomePhone(changed: () => void) {
  const media = window.matchMedia?.(homePhoneQuery);
  media?.addEventListener?.("change", changed);
  return () => media?.removeEventListener?.("change", changed);
}

export function useHomePhone() {
  return useSyncExternalStore(
    watchHomePhone,
    () => window.matchMedia?.(homePhoneQuery).matches ?? false,
  );
}

/** Tab follows the page, so phones order the elements themselves. */
export function HomeHeading({
  title,
  subtitle,
  reopen,
  prompt,
  newButton,
}: Readonly<
  Record<"title" | "subtitle" | "reopen" | "prompt" | "newButton", ReactNode>
>) {
  const phone = useHomePhone();
  return (
    <div className={`studio-home-heading${prompt ? " has-prompt" : ""}`}>
      {phone
        ? [title, newButton, prompt, subtitle, reopen]
        : [title, subtitle, reopen, prompt, newButton]}
    </div>
  );
}

export function HomePrompt({ surface }: { surface: ChatSurface }) {
  const open = useStudioValue(surface.open);
  return (
    <button
      ref={surface.button}
      type="button"
      className={buttonClassName({
        variant: "secondary",
        className: "studio-home-prompt",
      })}
      aria-expanded={open}
      aria-keyshortcuts="/"
      onClick={() => (open ? surface.close() : surface.show(false))}
    >
      <ChatIcon size={16} /> Start from a prompt
    </button>
  );
}

export function HomeTourCard({
  busy,
  onTour,
  quickStart,
  onStart,
}: {
  busy: boolean;
  onTour: (launcher: HTMLButtonElement) => void;
  quickStart: StudioSource | undefined;
  onStart: (source: StudioSource, trigger: HTMLElement) => void;
}) {
  return (
    <section className="studio-home-tour" aria-label="Hands-free live tour">
      <div className="studio-home-landscape" aria-hidden="true">
        <SkylineArt variant="c2" layout="compact" />
      </div>
      <div className="studio-home-tour-copy">
        <div className="studio-home-eyebrow">Hands-free tour · about 2 min</div>
        <h2>Watch a finished game play, then see how it was made</h2>
        <p>
          Drives a real game through all six stages. Pause or take over at any
          point.
        </p>
      </div>
      <div className="studio-home-tour-actions">
        <Button
          type="button"
          variant="primary"
          className="studio-home-live-tour"
          data-tour="welcome-live-tour"
          aria-busy={busy || undefined}
          aria-disabled={busy || undefined}
          onClick={(event) => {
            if (!busy) onTour(event.currentTarget);
          }}
        >
          <StrokeIcon size={16}>
            <path d="M7 5l12 7-12 7z" fill="currentColor" stroke="none" />
          </StrokeIcon>
          {busy ? "Loading live tour…" : "Start live tour"}
        </Button>
        {quickStart && (
          <Button
            type="button"
            variant="secondary"
            onClick={(event) => onStart(quickStart, event.currentTarget)}
          >
            {quickStart.label}
          </Button>
        )}
      </div>
    </section>
  );
}

export function HomeTemplates({
  sources,
  onStart,
  persistent,
}: {
  sources: readonly StudioSource[];
  onStart: (source: StudioSource, trigger: HTMLElement) => void;
  persistent: boolean;
}) {
  if (!sources.length) return null;
  return (
    <section className="studio-home-templates" aria-label="Templates">
      <div className="studio-home-template-heading">
        <h2>
          {sources.every((source) => source.kind === "template")
            ? "Start from a template"
            : "Starting points"}
        </h2>
        <p>
          {persistent
            ? "Opens a new draft. Save it to keep your changes."
            : "Draft changes are session-only."}
        </p>
      </div>
      <ul className="studio-home-template-list">
        {sources.map((source) => {
          const [title, kind, description] = startingPointCopy(source);
          return (
            <li key={source.id}>
              <button
                type="button"
                aria-label={source.label}
                aria-description={description}
                className="studio-home-template"
                data-preview={source.preview ? "" : undefined}
                onClick={(event) => onStart(source, event.currentTarget)}
              >
                {source.preview && (
                  <span className="studio-home-mini" aria-hidden="true">
                    {source.preview.map((symbol, index) => (
                      <SymbolGlyph key={index} symbol={symbol} />
                    ))}
                  </span>
                )}
                <span className="studio-home-template-title">{title}</span>
                {kind && (
                  <span className="studio-home-template-kind">{kind}</span>
                )}
                {description && <small>{description}</small>}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
