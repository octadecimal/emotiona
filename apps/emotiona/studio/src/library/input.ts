export const maxImportBytes = 256 * 1024;
const maxRows = 8 * 4096 + 1;

export function requireBoundedImport(text: string) {
  if (
    text.length > maxImportBytes ||
    new TextEncoder().encode(text).length > maxImportBytes
  )
    throw new Error("Choose a definition or table of at most 256 KiB.");
}

export function readImportJson(text: string): unknown {
  requireBoundedImport(text);
  const json = text.replace(/^\uFEFF/u, "");
  const stack: (Set<string> | null)[] = [];
  // JSON.parse checks grammar. Inspect the original tokens for duplicate keys
  // and excessive nesting before returning the parsed data to draft validators.
  const value: unknown = JSON.parse(json);
  const tokens = /("(?:[^"\\]|\\[\s\S])*")([ \t\r\n]*:)?|([{}[\]])/gu;
  for (const match of json.matchAll(tokens)) {
    const [, quoted, colon, bracket] = match;
    if (bracket === "{" || bracket === "[") {
      if (stack.length >= 32)
        throw new Error("The definition is nested too deeply.");
      stack.push(bracket === "{" ? new Set() : null);
    } else if (bracket) {
      stack.pop();
    } else if (quoted && colon) {
      const key = String(JSON.parse(quoted));
      const keys = stack.at(-1);
      if (keys?.has(key))
        throw new Error(`Duplicate definition field “${key}”.`);
      keys?.add(key);
    }
  }
  return value;
}

export const tableHeaders = {
  strips: ["reel (1-based)", "stop (1-based)", "symbol ID"],
  paytable: ["symbol ID", "match count", "total wager multiplier"],
} as const;
export type TableKind = keyof typeof tableHeaders;

export function readTable(text: string, kind: TableKind) {
  requireBoundedImport(text);
  const source = text.replace(/^\uFEFF/u, "").trimEnd();
  const separator = source.split(/\r?\n/u, 1)[0]?.includes("\t") ? "\t" : ",";
  const cell = /(?:"((?:[^"]|"")*)"|([^"\r\n,\t]*))([,\t]|\r\n|\n|$)/y;
  const rows: string[][] = [];
  let row: string[] = [];
  while (cell.lastIndex < source.length) {
    const match = cell.exec(source);
    if (!match) throw new Error("Use a valid CSV or tab-separated table.");
    const [, quoted, plain, next] = match;
    const value = (quoted?.replaceAll('""', '"') ?? plain ?? "").trim();
    if (
      /^[=+\-@]/u.test(value) ||
      Array.from(value).some((character) => {
        const code = character.charCodeAt(0);
        return code < 32 || code === 127;
      })
    )
      throw new Error(
        "Formula cells and control characters are refused. Paste values only.",
      );
    if (value.length > 64 || row.length === 3)
      throw new Error("Use three columns with at most 64 characters per cell.");
    row.push(value);
    if (next === separator) {
      if (cell.lastIndex === source.length)
        throw new Error("A table cell is missing.");
    } else if (next === "," || next === "\t") {
      throw new Error("Use one separator throughout the table.");
    } else {
      if (row.length !== 3)
        throw new Error("Each row must have three columns.");
      rows.push(row);
      row = [];
      if (rows.length > maxRows)
        throw new Error("The table has too many rows.");
    }
  }
  const [header, ...data] = rows;
  if (!tableHeaders[kind].every((column, index) => header?.[index] === column))
    throw new Error(
      "The header must match the three column names and units shown above.",
    );
  if (!data.length) throw new Error("Include at least one data row.");
  return data;
}
