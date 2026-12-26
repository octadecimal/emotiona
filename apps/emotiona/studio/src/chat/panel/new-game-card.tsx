import { Button } from "@slotbench/ui/button";
// A game built from a description. Creating it leaves the open game alone,
// replacing the open game is one undo step, and discarding it keeps nothing.

import { use, useMemo } from "react";
import type { ReactNode } from "react";
import { useStudioValue } from "../../model/draft";
import { SymbolGlyph } from "../../stage-kit/symbol-glyph";
import { useStudioSavedGameId } from "../../stage-kit/saved-game-id";
import type { BuiltGame } from "../new-game";
import { targets } from "../describe-game";
import {
  CompactFigures,
  estimateTag,
  Figures,
  FollowUps,
  Head,
  OptimizeButton,
  Status,
  UndoControl,
} from "./cards";
import type { CardProps } from "./cards";
import * as copy from "./copy";
import { describeNewGame } from "./new-game-view";
import { GameOpenerContext } from "./open-game";
import { rtpTarget } from "./proposal-view";
import type { CreatedGameEntry, NewGameEntry, ReplacedEntry } from "./session";
import "./new-game.css";
import "./proposal.css";

const titleOf = (name: string) => `New game: ${name}`;

function Spec({ name, children }: { name: string; children: ReactNode }) {
  return (
    <li>
      <span>{name}</span>
      <span>{children}</span>
    </li>
  );
}

/** What Studio built, with the actions its place offers. It needs no open game. */
export function NewGameCard({
  name,
  game,
  children,
}: {
  name: string;
  game: BuiltGame;
  children: ReactNode;
}) {
  const view = useMemo(() => describeNewGame(game), [game]);
  return (
    <article className="studio-chat-reply" aria-label="New game proposal">
      <Head
        tone="skipped"
        title={titleOf(name)}
        small="Studio built this from your description. Nothing is created yet."
      />
      <ul className="studio-chat-spec">
        <Spec name="Grid">{view.grid}</Spec>
        <li>
          <span>Symbols</span>
          <span className="studio-chat-syms">
            {view.symbols.map(({ symbol, scatter }) => (
              <span key={symbol.id}>
                <SymbolGlyph symbol={symbol} />
                {symbol.name}
                {scatter && " (scatter)"}
              </span>
            ))}
          </span>
        </li>
        {view.freeSpins && <Spec name="Free Spins">{view.freeSpins}</Spec>}
        {view.holdSpin && <Spec name="Hold & Spin">{view.holdSpin}</Spec>}
        {view.leftOut && (
          <Spec name="Left out">
            {view.leftOut}. Studio can’t build this from a description yet.
          </Spec>
        )}
        {view.targetRtp && <Spec name="Target RTP">{view.targetRtp}</Spec>}
        {view.profile && <Spec name="Volatility profile">{view.profile}</Spec>}
      </ul>
      {view.rows.length > 0 && (
        <div className="studio-chat-figs">
          <div>
            <span className="ui-label">Studio’s figures</span>
            {view.estimate && estimateTag}
          </div>
          <table>
            <thead>
              <tr>
                <th scope="col">Metric</th>
                <th scope="col">Draft</th>
                <th scope="col">Target</th>
              </tr>
            </thead>
            <tbody>
              {view.rows.map(([metric, draft, target]) => (
                <tr key={metric}>
                  <th scope="row">{metric}</th>
                  <td>{draft}</td>
                  <td>{target}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {view.disclosure && (
        <p className="studio-chat-disclose">{view.disclosure}</p>
      )}
      {view.unproven && <p className="studio-chat-note">{copy.unproven}</p>}
      {view.warnings.map((warning) => (
        <p key={warning} className="studio-chat-note">
          {warning}
        </p>
      ))}
      {game.payoutWarnings.length > 0 && (
        <details className="studio-chat-what">
          <summary>
            Planned payouts at risk: <b>{game.payoutWarnings.length}</b>
          </summary>
          <p className="studio-chat-note">
            Generate may fall short of seeds for these exact payouts.
          </p>
          <ul className="studio-chat-diffs">
            {game.payoutWarnings.map((warning) => (
              <li key={warning}>
                <span>{warning}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {children}
    </article>
  );
}

/** The three choices for a described game while another one is open. */
function Waiting({
  session,
  card,
  actions,
}: CardProps & { card: Extract<NewGameEntry, { status: "waiting" }> }) {
  const opener = use(GameOpenerContext);
  const pending = useStudioValue(session.draft.pending);
  const dirty = useStudioValue(session.draft.dirty);
  const { id, name, game } = card;
  return (
    <NewGameCard name={name} game={game}>
      {pending && <p className="studio-chat-note">{copy.pendingFirst}</p>}
      <div className="studio-chat-actions">
        {opener && (
          <Button
            type="button"
            variant="secondary"
            className="studio-chat-sm"
            onClick={({ currentTarget }) => {
              opener.open(
                {
                  id: "described-game",
                  name,
                  label: name,
                  kind: "custom",
                  input: () => game.draft,
                },
                currentTarget,
                () => session.markCreated(id),
              );
            }}
          >
            Create as new game
          </Button>
        )}
        <Button
          type="button"
          className="studio-chat-sm"
          disabled={pending}
          onClick={() => {
            session.replaceGame(id);
            actions.settled();
          }}
        >
          Replace this game
        </Button>
        <Button
          type="button"
          className="studio-chat-sm"
          onClick={() => {
            session.discard(id);
            actions.settled();
          }}
        >
          Discard
        </Button>
      </div>
      <p className="studio-chat-note">
        Replace this game is one undo step;{" "}
        {dirty || pending
          ? "Create as new game asks first, because this game has unsaved changes."
          : "Create as new game leaves this game and its chat as they are."}
      </p>
    </NewGameCard>
  );
}

const settledWords = (
  name: string,
  status: Exclude<NewGameEntry["status"], "waiting">,
) =>
  ({
    created: `Created “${name}” as a new game. This game is unchanged.`,
    "created-on-home": `Created “${name}” from this proposal, on Home.`,
    replaced: "Replaced this game with the proposal (see below).",
    discarded: `Discarded “${titleOf(name)}”. Nothing changed.`,
  })[status];

export function NewGameReply(props: CardProps & { card: NewGameEntry }) {
  const { card } = props;
  if (card.status === "waiting") return <Waiting {...props} card={card} />;
  return (
    <div className="studio-chat-reply is-quiet">
      <p>{settledWords(card.name, card.status)}</p>
    </div>
  );
}

export function CompactNewGame({
  card,
  actions,
}: Pick<CardProps, "actions"> & { card: NewGameEntry }) {
  if (card.status === "discarded")
    return <p className="studio-chat-note">{copy.discarded}</p>;
  if (card.status !== "waiting") return null;
  return (
    <div className="studio-chat-line">
      <Status tone="skipped" />
      <span className="studio-chat-changed">Waiting: {titleOf(card.name)}</span>
      <Button
        type="button"
        variant="secondary"
        className="studio-chat-sm"
        onClick={actions.review}
      >
        Review
      </Button>
    </div>
  );
}

export function CreationSteps({
  targetRtp,
  features,
  created = false,
}: Pick<CreatedGameEntry, "targetRtp" | "features"> & { created?: boolean }) {
  return (
    <ol className="studio-chat-creation-steps">
      <li aria-current={created ? undefined : "step"}>
        <span>
          <b>Create game</b> · {created ? "done" : "a playable draft now"}
        </span>
      </li>
      {targetRtp && (
        <li aria-current={created ? "step" : undefined}>
          <span>
            <b>Run Optimize until {rtpTarget(targetRtp)}</b>
            {features.length
              ? ` · exact RTP with ${features.join(" and ")}`
              : " · refine the draft’s RTP"}
          </span>
        </li>
      )}
    </ol>
  );
}

export function CreatedGameCard({
  session,
  actions,
  card,
  compact = false,
}: CardProps & { card: CreatedGameEntry; compact?: boolean }) {
  const { name, figures, estimate, targetRtp, features } = card;
  const { value } = useStudioValue(session.draft.revision);
  const currentRtp = useMemo(() => targets(value)?.rtp, [value]);
  const title = `Created “${name}”`;
  const button =
    targetRtp && targetRtp === currentRtp && actions.optimizeUntilTarget ? (
      <OptimizeButton actions={actions} target={rtpTarget(targetRtp)} />
    ) : null;
  if (compact) {
    const rtp = figures[0];
    return (
      <article className="studio-chat-line" aria-label="Game created">
        <Status tone="passed" />
        <span className="studio-chat-changed">{title}</span>
        {rtp && (
          <span className="studio-chat-note">
            {rtp.before} RTP · {rtp.after} target
          </span>
        )}
        {button}
      </article>
    );
  }
  return (
    <article className="studio-chat-reply" aria-label="Game created">
      <Head
        tone="passed"
        title={title}
        small="A playable draft. Its undo history and its chat start here."
      />
      {figures.length > 0 && (
        <Figures figures={figures} estimate={estimate} target />
      )}
      <CreationSteps targetRtp={targetRtp} features={features} created />
      {button && <div className="studio-chat-actions">{button}</div>}
    </article>
  );
}

export function ReplacedCard({
  session,
  note,
  actions,
}: CardProps & { note: ReplacedEntry }) {
  const saved = useStudioSavedGameId() !== undefined;
  const { name } = note;
  return (
    <article className="studio-chat-reply" aria-label="Applied change">
      <Head
        tone="passed"
        title={copy.replacedGame}
        small="Applied as one undo step."
      />
      <ul className="studio-chat-diffs">
        {[
          ...note.lines,
          `The ${saved ? "saved name" : "name"} stays “${name}”`,
        ].map((line) => (
          <li key={line}>
            <span>{line}</span>
          </li>
        ))}
      </ul>
      <Figures figures={note.figures} estimate={note.estimate} />
      <div className="studio-chat-actions">
        {note.point && <UndoControl session={session} note={note.point} />}
      </div>
      {note.point && (
        <FollowUps
          session={session}
          actions={actions}
          point={note.point}
          natural={note.natural}
          optimize
        />
      )}
    </article>
  );
}

export function CompactReplaced({
  session,
  note,
  actions,
}: CardProps & { note: ReplacedEntry }) {
  return (
    <>
      <div className="studio-chat-line">
        <Status tone="passed" />
        <span className="studio-chat-changed">{copy.replacedGame}</span>
      </div>
      <CompactFigures note={note} />
      <div className="studio-chat-actions">
        {note.point && <UndoControl session={session} note={note.point} />}
      </div>
      {note.point && (
        <FollowUps
          session={session}
          actions={actions}
          point={note.point}
          natural={note.natural}
          optimize
        />
      )}
    </>
  );
}
