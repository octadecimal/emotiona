import type { CSSProperties } from "react";
import { symbolVectors } from "../showcase/symbol-vectors";
import type { LinesSymbol } from "./lines-draft";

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
