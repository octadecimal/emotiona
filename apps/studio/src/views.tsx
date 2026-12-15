import { useEffect, useRef } from "react";
import type { MouseEvent, ReactNode } from "react";
import { Landscape } from "./landscape";
import { ReplayLauncher } from "./replay/replay";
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

export function PageHeading({ children }: { children: ReactNode }) {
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

export function SignOutButton({
  username,
  onClick,
}: {
  username?: string | undefined;
  onClick: ButtonHandler;
}) {
  return (
    <button
      className="button button-quiet sign-out"
      type="button"
      aria-label="Sign out"
      title={username ? `Signed in as ${username}` : undefined}
      onClick={onClick}
    >
      <Icon>
        <path d="M9 4H5v16h4M16 8l4 4-4 4M20 12H9" />
      </Icon>
      <span className="sign-out-label">Sign out</span>
    </button>
  );
}

function NavButton({
  label,
  title,
  visibleLabel,
  onClick,
  children,
}: {
  label: string;
  title?: string | undefined;
  visibleLabel: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      className="button button-quiet account-nav-button"
      type="button"
      aria-label={label}
      title={title}
      onClick={onClick}
    >
      <Icon>{children}</Icon>
      <span className="account-nav-label">{visibleLabel}</span>
    </button>
  );
}

export function AccountsButton({ onClick }: { onClick: () => void }) {
  return (
    <NavButton label="Accounts" visibleLabel="Accounts" onClick={onClick}>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.3c2 .7 3.5 2.5 3.5 5.7" />
    </NavButton>
  );
}

export function AccountButton({
  username,
  onClick,
}: {
  username: string;
  onClick: () => void;
}) {
  return (
    <NavButton
      label="Your account"
      title={`Signed in as ${username}`}
      visibleLabel={username}
      onClick={onClick}
    >
      <circle cx="12" cy="8" r="4" />
      <path d="M4.5 20.5c0-4 3.4-6.5 7.5-6.5s7.5 2.5 7.5 6.5" />
    </NavButton>
  );
}

function ExampleBadge() {
  return <span className="example-badge">Example</span>;
}

interface WorkspaceActionsProps {
  game: SessionGame;
  onWelcome: ButtonHandler;
  onCreate: ButtonHandler;
  onTour: ButtonHandler;
  returnLabel?: string;
  showCreate?: boolean;
}

export function WorkspaceActions({
  game,
  onWelcome,
  onCreate,
  onTour,
  returnLabel = "Welcome",
  showCreate = true,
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
          {returnLabel}
        </button>
      </nav>
      <p
        className={`current-game${game.kind === "example" ? " current-example" : ""}`}
      >
        <span className="sr-only">Current game</span>
        <span className="current-name">{game.name}</span>
        {game.kind === "example" && <ExampleBadge />}
      </p>
      <button
        className="button button-quiet tour-launch"
        type="button"
        aria-label="Guided tour"
        title="Guided tour"
        onClick={onTour}
      >
        <TourIcon />
        <span>Guided tour</span>
      </button>
      {showCreate && (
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
      )}
    </div>
  );
}

function TourIcon() {
  return (
    <Icon>
      <path d="M12 2l2.3 7.7L22 12l-7.7 2.3L12 22l-2.3-7.7L2 12l7.7-2.3z" />
    </Icon>
  );
}

export function Welcome({
  onCreate,
  onExplore,
  onTour,
  onReplayOpenChange,
  onOpen,
  returning = false,
  recents,
  sessionOnly = false,
}: {
  onCreate: ButtonHandler;
  onExplore: () => void;
  onTour: ButtonHandler;
  onReplayOpenChange: (open: boolean) => void;
  onOpen?: ButtonHandler | undefined;
  returning?: boolean;
  recents?: ReactNode;
  sessionOnly?: boolean;
}) {
  return (
    <main className="studio-container">
      <section className="landscape-frame welcome-frame">
        <Landscape animated />
        <div className="welcome-copy">
          <PageHeading>
            {returning ? (
              "Welcome back"
            ) : (
              <>
                Welcome to
                <br /> Emotiona Studio
              </>
            )}
          </PageHeading>
          <p className="welcome-purpose">
            {returning
              ? "Fixed-payout games save automatically. Only you can see unfinished drafts."
              : "Explore how payout targets and generator odds shape a pool of slot outcomes."}
          </p>
          <div className="welcome-actions">
            {onOpen && returning && <OpenGameButton onClick={onOpen} primary />}
            <button
              className={`button button-${returning ? "secondary" : "primary"}`}
              type="button"
              aria-label={returning ? "New game · Create your game" : undefined}
              onClick={onCreate}
            >
              <Icon>
                <path d="M12 5v14M5 12h14" />
              </Icon>{" "}
              {returning ? "New game" : "Create your game"}
            </button>
            {onOpen && !returning && <OpenGameButton onClick={onOpen} />}
          </div>
          <div className="welcome-actions welcome-tools">
            <button
              className={`button button-${returning ? "quiet" : "secondary"}`}
              type="button"
              onClick={onTour}
            >
              <TourIcon /> Take the guided tour
            </button>
            <button
              className={`button button-${returning ? "quiet" : "secondary"} example-action`}
              type="button"
              onClick={onExplore}
            >
              <SunIcon /> Explore Solar Ridge <ExampleBadge />
            </button>
            <ReplayLauncher onOpenChange={onReplayOpenChange} />
          </div>
          {onOpen ? (
            <p className="session-note">
              {!returning &&
                "Fixed-payout games save automatically. Only you can see unfinished drafts. "}
              {sessionOnly && "Symbol drafts and runs are session only. "}
              {"Samples and replays live in this tab."}
            </p>
          ) : (
            <SessionNote />
          )}
        </div>
      </section>
      {recents}
    </main>
  );
}

function OpenGameButton({
  onClick,
  primary = false,
}: {
  onClick: ButtonHandler;
  primary?: boolean;
}) {
  return (
    <button
      className={`button button-${primary ? "primary" : "secondary"}`}
      type="button"
      onClick={onClick}
    >
      <Icon>
        <path d="M3 18V6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v1M3 19l3-8h16l-3 9H3Z" />
      </Icon>
      Open game
    </button>
  );
}
