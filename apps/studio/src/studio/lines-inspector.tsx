import { resolveActiveTargets } from "../model/active-targets";
import { buildAllocationLedger } from "../model/lines-allocation";
import { mixHitRate } from "../model/live-mix";
import { useDisplayFormatters } from "../preferences/format";
import { multiplier } from "../model/live-mix-display";
import { TargetInspector } from "../targets/live-mix-inspector";
import { useStudioValue } from "../model/draft";
import { gameView } from "../model/lines-game-view";
import type { LinesDraft } from "../model/lines-draft";
import { ScenarioInspector } from "../editor/lines-scenario";
import { PathInspector } from "../editor/paylines";
import { paySelection } from "../editor/paytable";
import { PaytableInspector } from "../editor/paytable-inspector";
import { ReelInspector, useSelectedStop } from "../editor/reel-inspector";
import type { EditorProps } from "../model/registry";
import { SymbolDetails } from "../editor/symbol-inspector";
import { ThemeKitInspector } from "../editor/theme-kit-inspector";

export function LinesInspector(props: EditorProps<LinesDraft>) {
  const { draft, stage, available } = props;
  const pending = useStudioValue(draft.pending);
  const view = useStudioValue(gameView(draft));
  const selection = useStudioValue(draft.selection);
  const award = paySelection(selection);
  const position = useSelectedStop(draft);
  const pendingStage = pending ? draft.pendingEditor() : undefined;
  const targetsAvailable = available.includes("targets");
  const gameAvailable = available.includes("game");
  const targetPending = pendingStage === "targets";
  const gamePending = pendingStage === "game";
  const isTargets = stage === "targets";
  const isGame = stage === "game";

  if (!isGame && !isTargets && !gamePending && !targetPending) {
    return stage ? (
      <GameSummary {...props} />
    ) : (
      <p>Inspector is unavailable in this preview.</p>
    );
  }

  return (
    <>
      {(targetsAvailable || targetPending) && (isTargets || targetPending) && (
        <div hidden={!targetsAvailable || !isTargets || gamePending}>
          <TargetInspector {...props} />
        </div>
      )}
      {(gameAvailable || gamePending) && (isGame || gamePending) && (
        <div hidden={!gameAvailable || !isGame || targetPending}>
          {view === "Theme" ? (
            <ThemeKitInspector draft={draft} />
          ) : view === "Paylines" ? (
            <PathInspector draft={draft} />
          ) : view === "Win Rules" ? (
            <ScenarioInspector draft={draft} />
          ) : award ? (
            <PaytableInspector draft={draft} {...award} />
          ) : position ? (
            <ReelInspector {...props} position={position} />
          ) : selection?.kind === "symbol" ? (
            <SymbolDetails {...props} />
          ) : (
            <GameSummary {...props} />
          )}
        </div>
      )}
      {!stage && !pending && <p>Inspector is unavailable in this preview.</p>}
    </>
  );
}

function GameSummary({ draft }: EditorProps<LinesDraft>) {
  const { value } = useStudioValue(draft.revision);
  const { formatFractionPercent } = useDisplayFormatters();
  const { mix, wager } = resolveActiveTargets(value);
  const ledger = buildAllocationLedger(mix, wager);
  const lengths = value.strips.map((strip) => strip.length);
  const features = [
    value.freeSpins && "Free Spins",
    value.holdSpin && "Hold & Spin",
    value.gridEffects && "Grid effects",
  ].filter(Boolean);
  const rows = [
    ["Symbols", value.symbols.length],
    [
      "Reels",
      new Set(lengths).size === 1
        ? `${lengths.length} × ${lengths[0]} stops`
        : `${lengths.length} · ${lengths.join(", ")} stops`,
    ],
    [
      "Paylines",
      `${value.lines.filter((line) => line.enabled !== false).length} enabled`,
    ],
    ["Features", features.join(", ") || "None"],
    ["Max win", multiplier(mix.cap)],
  ] as const;
  return (
    <div className="studio-game-summary">
      <div>
        <div className="ui-eyebrow">Nothing selected</div>
        <h2 className="ui-heading">Game summary</h2>
      </div>
      <div className="studio-summary-figures">
        {[
          [
            "Target RTP",
            formatFractionPercent(ledger.contribution, {
              standardDigits: 2,
              trimStandardTrailingZeros: false,
            }),
          ],
          [
            "Hit rate",
            formatFractionPercent(mixHitRate(ledger), {
              standardDigits: 1,
              trimStandardTrailingZeros: false,
            }),
          ],
        ].map(([label, amount]) => (
          <div key={label}>
            <div className="ui-label">{label}</div>
            <div className="ui-figure">{amount}</div>
          </div>
        ))}
      </div>
      <dl>
        {rows.map(([label, text]) => (
          <div key={label}>
            <dt className="ui-label">{label}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
      <div className="ui-label">
        Select a symbol, reel or payout to edit it here.
      </div>
    </div>
  );
}
