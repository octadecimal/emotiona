import type { StudioSource } from "../model/registry";
import { StrokeIcon } from "../stage-kit/icons";
import "./home.css";

export function HomeTourCard({
  busy,
  onTour,
  onQuickStart,
}: {
  busy: boolean;
  onTour: () => void;
  onQuickStart: (() => void) | undefined;
}) {
  return (
    <section className="studio-home-tour" aria-label="Hands-free live tour">
      <svg
        className="studio-home-landscape"
        viewBox="0 0 340 120"
        preserveAspectRatio="xMidYMax slice"
        aria-hidden="true"
      >
        <g fill="#8fb8c4" opacity=".6">
          <circle cx="30" cy="40" r="1" />
          <circle cx="118" cy="30" r="1" />
          <circle cx="205" cy="46" r="1" />
          <circle cx="292" cy="34" r="1" />
          <circle cx="322" cy="52" r="1" />
        </g>
        <path
          fill="#26414b"
          d="M0 84Q40 60 86 76T170 62T262 74T340 56V120H0Z"
        />
        <path fill="#172d39" d="M0 98Q52 78 110 92T220 82T340 88V120H0Z" />
        <path fill="#0e202c" d="M0 110Q70 96 150 106T340 102V120H0Z" />
      </svg>
      <div className="studio-home-tour-copy">
        <div className="studio-home-eyebrow">Hands-free tour · about 2 min</div>
        <h2>See a game go from reels to export</h2>
        <p>
          Drives a real game through all six stages. Pause or take over at any
          point.
        </p>
      </div>
      <div className="studio-home-tour-actions">
        <button
          type="button"
          className="button button-secondary"
          data-tour="welcome-live-tour"
          aria-busy={busy || undefined}
          disabled={busy}
          onClick={onTour}
        >
          <StrokeIcon size={16}>
            <path d="M7 5l12 7-12 7z" fill="currentColor" stroke="none" />
          </StrokeIcon>
          {busy ? "Loading live tour…" : "Start live tour"}
        </button>
        {onQuickStart && (
          <button type="button" className="button" onClick={onQuickStart}>
            Quick start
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
        <h2>Start from a template</h2>
        <p>
          {persistent
            ? "Opens a new draft. Save it to keep your changes."
            : "Draft changes are session-only."}
        </p>
      </div>
      <div className="studio-home-template-list">
        {sources.map((source) => {
          const [title, badge, description] = templateCopy[source.id] ?? [
            source.name,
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
