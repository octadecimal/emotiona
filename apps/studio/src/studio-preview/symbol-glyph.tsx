import type { CSSProperties } from "react";
import type { LinesSymbol } from "./lines-draft";

export function SymbolGlyph({ symbol }: { symbol: LinesSymbol }) {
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
