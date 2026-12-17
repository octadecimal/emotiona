import { useEffect, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { LinesSymbol } from "./lines-draft";

const vectorIcons: Record<string, ReactNode> = {
  "🍒": (
    <>
      <path
        d="M12 32Q22 22 23 7Q33 16 34 33"
        fill="none"
        stroke="#a6d978"
        strokeWidth="3"
      />
      <path fill="#69cd90" d="M24 10Q31 -1 43 9Q36 17 24 10" />
      <g fill="#ef5372">
        <circle cx="13" cy="32" r="10" />
        <circle cx="34" cy="33" r="10" />
      </g>
      <path d="M7 31l5-4m16 6 5-5" stroke="#ffd2d8" strokeWidth="3" />
    </>
  ),
  "🍋": (
    <>
      <path fill="#ffdb63" d="M4 40C5 22 14 6 38 9L44 6L43 14Q40 44 11 41Z" />
      <path
        d="M12 29Q16 18 27 15"
        stroke="#fff6b1"
        strokeWidth="4"
        fill="none"
      />
      <path fill="#70ce88" d="M36 9Q32 0 17 5L28 11Z" />
    </>
  ),
  "🔔": (
    <>
      <circle fill="#ffb751" cx="24" cy="39" r="6" />
      <path
        fill="#ffcb62"
        d="M6 36Q12 30 12 18Q12 9 21 8V4H27V8Q36 9 36 18Q36 30 42 36Z"
      />
      <path
        d="M17 24Q17 13 22 13"
        stroke="#fff3ad"
        strokeWidth="4"
        fill="none"
      />
    </>
  ),
  "⭐": (
    <>
      <path
        fill="#b19af3"
        d="M24 2L31 16L47 19L35 30L38 46L24 38L10 46L13 30L1 19L17 16Z"
      />
      <path fill="#e1d5ff" d="M24 2V25L1 19L17 16Z" />
    </>
  ),
  "💎": (
    <>
      <path fill="#55c5eb" d="M2 17L12 5H36L46 17L24 44Z" />
      <path fill="#adf6ff" d="M2 17H46L36 5L31 17L24 5L16 17L12 5Z" />
      <path fill="#208cd0" d="M16 17H32L24 44Z" />
      <path fill="#7fe8ff" d="M2 17H16L24 44Z" />
    </>
  ),
  "7️⃣": (
    <path
      fill="#ff7986"
      stroke="#ffd0be"
      strokeWidth="2"
      d="M6 5H42V14Q26 29 26 44H12Q14 27 29 16H16L14 20H6Z"
    />
  ),
};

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
                {vectorIcons[icon]}
              </svg>
            </span>
          );
        }),
      )}
    </div>
  );
}

export function SymbolGlyph({ symbol }: { symbol: LinesSymbol }) {
  const vector = vectorIcons[symbol.icon];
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
