import { useState } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { useStudioNavigation } from "../../src/studio-navigation";
import { WorkspaceHeader } from "../../src/workspace-header";
import "../../src/styles.css";
import "../../src/tour/motion.css";
import "../../src/release-history/release-history.css";

const game = {
  id: "fixture",
  kind: "personal",
  name: "An exceptionally long and completely accessible game name",
} as const;
const noop = () => {};

function ExampleRunNavigation() {
  const { runNavHost, stickyHeight } = useStudioNavigation();
  return (
    <>
      <output aria-label="Sticky height">{stickyHeight}</output>
      {runNavHost &&
        createPortal(
          <nav
            aria-label="Fixture run views"
            style={{ display: "flex", minWidth: 0, overflow: "auto" }}
          >
            {[
              "Run 1",
              "Overview",
              "Playback",
              "Buckets",
              "Compare",
              "Checks",
            ].map((view) => (
              <button
                className="button button-quiet"
                type="button"
                key={view}
                style={{ flex: "0 0 5.7rem", whiteSpace: "nowrap" }}
              >
                {view}
              </button>
            ))}
          </nav>,
          runNavHost,
        )}
    </>
  );
}

function Fixture() {
  const [active, setActive] = useState(true);
  const state = new URLSearchParams(window.location.search).get("state");
  const warning = state === "warning";
  const returning = state === "example";
  return (
    <WorkspaceHeader
      active={active}
      game={game}
      gameIdentity={
        warning ? (
          <button
            className="button button-quiet"
            type="button"
            aria-label={`Game settings for ${game.name}: Not saved`}
            style={{
              display: "flex",
              width: "100%",
              justifyContent: "flex-start",
              paddingInline: 4,
              gap: 4,
            }}
          >
            <span aria-hidden="true">⚠</span>
            <span style={{ minWidth: 0, textAlign: "start" }}>
              <span className="current-name">{game.name}</span>
              <span style={{ display: "block", color: "var(--color-warning)" }}>
                Not saved
              </span>
            </span>
          </button>
        ) : undefined
      }
      onHome={noop}
      onReturn={returning ? noop : undefined}
      onNewGame={noop}
      onTour={noop}
      account={{ username: "fixture", role: "root" }}
      suspended={false}
      onAccount={noop}
      onAccounts={noop}
      onSignOut={noop}
      onHelpOpenChange={noop}
      onChangelogOpenChange={noop}
    >
      <main className="studio-container" style={{ minHeight: 1800 }}>
        <h1>Workspace fixture</h1>
        <button
          className="button button-secondary"
          type="button"
          onClick={() => setActive(!active)}
        >
          Toggle header
        </button>
        <ExampleRunNavigation />
      </main>
    </WorkspaceHeader>
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<Fixture />);
