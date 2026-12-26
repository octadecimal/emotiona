import { Button } from "@slotbench/ui/button";
import { Chip, Dot } from "@slotbench/ui/chip";
import { Panel, PanelBody, PanelHeader } from "@slotbench/ui/panel";
import { Status } from "@slotbench/ui/status";
import { TabPanel, Tabs } from "@slotbench/ui/tabs";
import type { Studio } from "mechanaria-studio-editing/studio";
import { Dock } from "mechanaria-studio-parts/dock";
import type { DockMode } from "mechanaria-studio-parts/dock";
import { Icon } from "mechanaria-studio-parts/icon";
import { useReadable } from "mechanaria-studio-parts/use-readable";
import { useEffect, useId, useState } from "react";
import type { ReactNode } from "react";
import type { View } from "./view.ts";

const mark = new URL("./mark.svg", import.meta.url).href;

export function Shell({
  studio,
  views,
  tools,
  children,
}: {
  readonly studio: Studio | undefined;
  readonly views: readonly View[];
  readonly tools: ReactNode;
  readonly children: ReactNode;
}) {
  const centreId = useId();
  const inspectorId = useId();
  const [dockMode, setDockMode] = useState<DockMode>("normal");
  const [active, setActive] = useState<Partial<Record<View["place"], string>>>(
    {},
  );

  useEffect(() => {
    if (!studio) return;
    const { selection } = studio;
    let last = selection.read().opened;
    return selection.subscribe(() => {
      const { opened } = selection.read();
      if (!opened || opened === last) return;
      last = opened;
      const view = views.find((item) => item.opens?.(opened));
      if (!view) return;
      setActive((current) => ({ ...current, [view.place]: view.id }));
      if (view.place === "dock")
        setDockMode((mode) => (mode === "hidden" ? "normal" : mode));
      if (view.place === "centre")
        setDockMode((mode) => (mode === "maximized" ? "normal" : mode));
    });
  }, [studio, views]);

  const forPlace = (place: View["place"]) =>
    studio
      ? views
          .filter((view) => view.place === place)
          .map(({ id, title, count, Component }) => ({
            value: id,
            label: (
              <>
                {title}
                {count && <ViewCount studio={studio} count={count} />}
              </>
            ),
            content: <Component studio={studio} />,
          }))
      : [];
  const select = (place: View["place"], value: string) =>
    setActive((current) => ({ ...current, [place]: value }));
  const centre = [
    { value: "preview", label: "Preview", content: children },
    ...forPlace("centre"),
  ];
  const rail = forPlace("rail");
  const inspector = forPlace("inspector");
  const dock = forPlace("dock");
  const inspectorTab = active.inspector ?? inspector[0]?.value;
  return (
    <main
      className="studio-shell"
      aria-label="Mechanaria studio"
      data-dock={dockMode}
    >
      <header className="studio-top">
        <div className="studio-brand">
          <img src={mark} alt="" />
          Mechanaria
        </div>
        {studio && <GameBar studio={studio} />}
      </header>
      <aside
        className="studio-rail"
        aria-label="Game structure"
        data-empty={rail.length === 0}
      >
        {rail.length ? (
          rail.map(({ value, content }) => <div key={value}>{content}</div>)
        ) : (
          <>
            <RailPanel
              title="Modules"
              description="What the game does. Kept in the game document."
            />
            <RailPanel
              title="Scenes"
              description="How it looks. Read-only here for now."
            />
          </>
        )}
      </aside>
      <section
        className="studio-centre"
        hidden={dockMode === "maximized"}
        aria-label="Centre"
      >
        <div className="studio-tabs">
          <Tabs
            appearance="underline"
            ariaLabel="Centre"
            tabsId={centreId}
            options={centre}
            value={active.centre ?? "preview"}
            onChange={(tab) => select("centre", tab)}
          />
          {(active.centre ?? "preview") === "preview" && (
            <div className="studio-controls">{tools}</div>
          )}
        </div>
        {centre.map(({ value, content }) => (
          <TabPanel
            key={value}
            className="studio-tabpanel"
            tabsId={centreId}
            name={value}
            active={(active.centre ?? "preview") === value}
          >
            {content}
          </TabPanel>
        ))}
      </section>
      <aside className="studio-inspector" aria-label="Inspector">
        <div className="studio-tabs">
          {inspectorTab && (
            <Tabs
              appearance="underline"
              ariaLabel="Inspector"
              tabsId={inspectorId}
              options={inspector}
              value={inspectorTab}
              onChange={(tab) => select("inspector", tab)}
            />
          )}
        </div>
        {inspector.map(({ value, content }) => (
          <TabPanel
            key={value}
            className="studio-tabpanel"
            tabsId={inspectorId}
            name={value}
            active={inspectorTab === value}
          >
            {content}
          </TabPanel>
        ))}
      </aside>
      <Dock
        className="studio-dock"
        label="Dock"
        tabs={dock}
        active={active.dock ?? dock[0]?.value ?? ""}
        onTab={(tab) => select("dock", tab)}
        mode={dockMode}
        onMode={setDockMode}
      />
    </main>
  );
}

function RailPanel({
  title,
  description,
}: {
  readonly title: string;
  readonly description: string;
}) {
  return (
    <Panel className="studio-rail-panel" aria-label={title}>
      <PanelHeader className="studio-rail-heading">
        <h2 className="studio-eyebrow">{title}</h2>
      </PanelHeader>
      <PanelBody className="studio-rail-body">{description}</PanelBody>
    </Panel>
  );
}

function ViewCount({
  studio,
  count,
}: {
  readonly studio: Studio;
  readonly count: (studio: Studio) => number;
}) {
  useReadable(studio.document);
  return <Chip>{count(studio)}</Chip>;
}

function GameBar({ studio }: { readonly studio: Studio }) {
  const {
    game,
    reading: { errors },
  } = useReadable(studio.document);
  const { playing, picture } = useReadable(studio.preview);
  const revisions = Object.entries(game.scenes);
  const issueCount = (
    <>
      <Status status={errors.length ? "failed" : "passed"} />
      {errors.length
        ? `${errors.length} error${errors.length === 1 ? "" : "s"}`
        : "No errors"}
    </>
  );
  const problemTarget = { kind: "problems" } as const;
  return (
    <>
      <span className="studio-muted">/</span>
      <h1 className="studio-title">{game.title}</h1>
      <div className="studio-sources">
        <span className="studio-eyebrow">This game links to</span>
        <SourceLink studio={studio} kind="math">
          <Dot className="studio-math-dot" /> Math{" "}
          <code title={game.math.identity}>
            {game.math.identity.slice(0, 7)}
          </code>
        </SourceLink>
        <SourceLink studio={studio} kind="scenes">
          <Dot className="studio-scenes-dot" /> Scenes
          {revisions.length === 1 && (
            <code>rev {revisions[0]?.[1].revision}</code>
          )}
        </SourceLink>
      </div>
      {studio.selection.canOpen(problemTarget) ? (
        <Button onClick={() => studio.selection.open(problemTarget)}>
          {issueCount}
        </Button>
      ) : (
        <span className="studio-issues" role="status">
          {issueCount}
        </span>
      )}
      <Button
        variant="primary"
        disabled={errors.length > 0 || picture === "none"}
        onClick={() =>
          playing ? studio.preview.pause() : studio.preview.play()
        }
      >
        <Icon name={playing ? "pause" : "play"} />{" "}
        {playing ? "Pause" : "Play round"}
      </Button>
    </>
  );
}

function SourceLink({
  studio,
  kind,
  children,
}: {
  readonly studio: Studio;
  readonly kind: "math" | "scenes";
  readonly children: ReactNode;
}) {
  return studio.selection.canOpen({ kind }) ? (
    <Button
      className="studio-source"
      onClick={() => studio.selection.open({ kind })}
    >
      {children}
    </Button>
  ) : (
    <span className="studio-source">{children}</span>
  );
}
