import { useEffect, useRef } from "react";
import type { MouseEvent, ReactNode } from "react";
import emotionaMark from "./emotiona.svg";
import { Landscape } from "./landscape";
import type { SessionGame } from "./session";

type ButtonHandler = (event: MouseEvent<HTMLButtonElement>) => void;

function Icon({ children, size = 18 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

function SunIcon() {
  return (
    <Icon>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" />
    </Icon>
  );
}

function SessionNote() {
  return (
    <p className="session-note">
      <Icon size={17}>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 11v5m0-8h.01" />
      </Icon>
      <span>
        Games live in this session. Reloading or closing this page clears your
        work.
      </span>
    </p>
  );
}

function PageHeading({ children }: { children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <h1 ref={heading} tabIndex={-1}>
      {children}
    </h1>
  );
}

export function Brand() {
  return (
    <div className="brand">
      <img src={emotionaMark} alt="" width="32" height="32" />
      <span>Emotiona</span>
    </div>
  );
}

function ExampleBadge() {
  return <span className="example-badge">Example</span>;
}

interface WorkspaceActionsProps {
  game: SessionGame;
  onWelcome: ButtonHandler;
  onCreate: ButtonHandler;
}

export function WorkspaceActions({
  game,
  onWelcome,
  onCreate,
}: WorkspaceActionsProps) {
  return (
    <div className="workspace-actions">
      <nav aria-label="Studio">
        <button
          className="button button-quiet"
          type="button"
          onClick={onWelcome}
        >
          <Icon>
            <path d="m10 6-6 6 6 6M4 12h16" />
          </Icon>{" "}
          Welcome
        </button>
      </nav>
      <p className="current-game">
        <span className="sr-only">Current game</span>
        <span className="current-name">{game.name}</span>
        {game.kind === "example" && <ExampleBadge />}
      </p>
      <button
        className="button button-primary new-game"
        type="button"
        onClick={onCreate}
      >
        <Icon>
          <path d="M12 5v14M5 12h14" />
        </Icon>{" "}
        New game
      </button>
    </div>
  );
}

export function Welcome({
  onCreate,
  onExplore,
}: {
  onCreate: ButtonHandler;
  onExplore: () => void;
}) {
  return (
    <main className="studio-container">
      <section className="landscape-frame welcome-frame">
        <Landscape animated />
        <div className="welcome-copy">
          <PageHeading>
            Welcome to
            <br /> Emotiona Studio
          </PageHeading>
          <p className="welcome-purpose">
            Explore how payout targets and generator odds shape a pool of slot
            outcomes.
          </p>
          <div className="welcome-actions">
            <button
              className="button button-primary"
              type="button"
              onClick={onCreate}
            >
              <Icon>
                <path d="M12 5v14M5 12h14" />
              </Icon>{" "}
              Create your game
            </button>
            <button
              className="button button-secondary example-action"
              type="button"
              onClick={onExplore}
            >
              <SunIcon /> Explore Solar Ridge <ExampleBadge />
            </button>
          </div>
          <SessionNote />
        </div>
      </section>
    </main>
  );
}

const exampleSettings = [
  ["Target return to player (RTP)", "96%"],
  ["Target hit rate", "30%"],
  ["Volatility profile", "Medium"],
  ["Retained pool target", "100,000"],
  ["Initial draw budget", "500,000"],
  ["Starting seed", "48,291"],
];

export function Workspace({ game }: { game: SessionGame }) {
  return (
    <main className="studio-container workspace">
      <section className="landscape-frame workspace-frame">
        <Landscape />
        <div className="workspace-identity">
          <div className="workspace-title">
            <PageHeading>{game.name}</PageHeading>
            {game.kind === "example" && <ExampleBadge />}
          </div>
          <p>
            {game.kind === "example"
              ? "Payout quota case study"
              : "Personal game"}
          </p>
        </div>
      </section>
      {game.kind === "example" ? (
        <section className="workspace-card">
          <h2>Starting settings</h2>
          <p>
            Can 110,000 draws fill a pool of 100,000 outcomes without changing
            the payout quotas? The Solar Ridge study starts with these settings
            before tightening the draw budget.
          </p>
          <dl className="example-settings">
            {exampleSettings.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : (
        <section className="workspace-card">
          <h2>Game session</h2>
          <SessionNote />
        </section>
      )}
    </main>
  );
}
