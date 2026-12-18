import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { symbolVectors } from "../showcase/symbol-vectors";
import type { LinesSymbol } from "./lines-draft";

// Decorative sample only. Opening Welcome never needs to load a player's game.
const welcomeRows = [
  ["🍋", "⭐", "🍒", "🔔", "7️⃣"],
  ["💎", "💎", "💎", "🍋", "🍒"],
  ["🔔", "7️⃣", "⭐", "🍒", "🔔"],
];

const minMatchLoopDelayMs = 5000;
const maxMatchLoopDelayMs = 8000;

function nextMatchDelayMs() {
  return (
    minMatchLoopDelayMs +
    Math.random() * (maxMatchLoopDelayMs - minMatchLoopDelayMs)
  );
}

export function WelcomeReels() {
  const [cycle, setCycle] = useState(0);

  useEffect(() => {
    if (
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      setCycle((current) => current + 1);
    }, nextMatchDelayMs());
    return () => {
      window.clearTimeout(timer);
    };
  }, [cycle]);

  return (
    <div className="studio-welcome-reels" aria-hidden="true">
      {welcomeRows.map((row, y) =>
        row.map((icon, x) => {
          const isWin = y === 1 && x < 3;
          return (
            <span key={`${x}-${y}`} className={isWin ? "win" : undefined}>
              <svg key={isWin ? cycle : undefined} viewBox="0 0 48 48">
                {symbolVectors[icon]}
              </svg>
            </span>
          );
        }),
      )}
    </div>
  );
}

export function SymbolGlyph({ symbol }: { symbol: LinesSymbol }) {
  const vector = symbolVectors[symbol.icon];
  if (vector) {
    return (
      <span
        className="studio-symbol-glyph studio-symbol-glyph-art"
        style={{ "--symbol-ink": symbol.color } as CSSProperties}
        aria-hidden="true"
      >
        <svg viewBox="0 0 48 48">{vector}</svg>
      </span>
    );
  }
  return (
    <span
      className="studio-symbol-glyph"
      style={{ "--symbol-ink": symbol.color } as CSSProperties}
      aria-hidden="true"
    >
      {symbol.icon}
    </span>
  );
}
