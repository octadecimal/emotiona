import { SkylineArt } from "../skyline-art";
import type { StudioSource } from "../model/registry";
import { StrokeIcon } from "../stage-kit/icons";
import "./home.css";

export function HomeTourCard({
  busy,
  onTour,
  quickStart,
  onStart,
}: {
  busy: boolean;
  onTour: (launcher: HTMLButtonElement) => void;
  quickStart: StudioSource | undefined;
  onStart: (source: StudioSource) => void;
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
        <button
          type="button"
          className="button button-primary studio-home-live-tour"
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
        </button>
        {quickStart && (
          <button
            type="button"
            className="button button-secondary"
            onClick={() => onStart(quickStart)}
          >
            {quickStart.label}
          </button>
        )}
      </div>
    </section>
  );
}

const templateCopy: Readonly<
  Record<string, readonly [string, string, string]>
> = {
  "orchard-lines": ["5×3 Lines", "Lines", "Six symbols and five paylines."],
  "orchard-free-spins": [
    "Orchard Free Spins",
    "Free Spins",
    "Star Free Spins with retriggers.",
  ],
  "pocket-lines": ["Pocket Lines", "Exact", "Two symbols, exact payouts."],
  "pocket-free-spins": [
    "Pocket Free Spins",
    "Exact",
    "Compact round, generation to export.",
  ],
  "solar-ways": ["243 Ways", "Ways", "2× wilds and Sticky-Wild Free Spins."],
  "cascade-temple": [
    "Cascade Free Spins",
    "Cascades",
    "Tumbles with an escalating multiplier.",
  ],
  "prism-clusters": [
    "Cluster & Effects",
    "Clusters",
    "Mystery, Coin Collect and cascades.",
  ],
  "vault-hold-spin": [
    "Hold & Spin",
    "Hold & Spin",
    "Carried coins and 3-spin resets.",
  ],
};

export function HomeTemplates({
  sources,
  onStart,
  persistent,
}: {
  sources: readonly StudioSource[];
  onStart: (source: StudioSource) => void;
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
      <div className="studio-home-template-list">
        {sources.map((source) => {
          const [title, badge, description] = templateCopy[source.id] ?? [
            source.label,
            source.badge,
            source.description,
          ];
          return (
            <button
              key={source.id}
              type="button"
              aria-label={source.label}
              aria-description={description}
              className="studio-home-template"
              onClick={() => onStart(source)}
            >
              <span className="studio-home-template-title">{title}</span>
              {badge && <span className="studio-home-chip">{badge}</span>}
              {description && <small>{description}</small>}
            </button>
          );
        })}
      </div>
    </section>
  );
}
