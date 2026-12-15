export type PaylineMode = "lines" | "any-pays";
export type PaylineDirection = "left-to-right" | "right-to-left" | "both";

export interface GridDimensions {
  readonly columns: number;
  readonly rows: number;
}

export interface PaylineBounds {
  readonly maxColumns: number;
  readonly maxRows: number;
  readonly maxCells: number;
  readonly maxLines: number;
}

export interface PaylineTier {
  readonly id: string;
  readonly mode: PaylineMode;
  readonly minCount: number;
}

interface PaylinePath<Row = number | null> {
  readonly id: string;
  // Array index is the zero-based column. null represents an unassigned row.
  readonly rows: readonly Row[];
}

type TemplateId = "classic" | "essentials" | "straight";

interface TemplateOrigin {
  readonly id: TemplateId;
  readonly label: string;
}

interface PaylineTemplate extends TemplateOrigin {
  readonly paths: readonly (readonly number[])[];
}

export interface PaylineDraft<Tier extends PaylineTier = PaylineTier> {
  readonly dimensions: GridDimensions;
  readonly direction: PaylineDirection;
  readonly paths: readonly PaylinePath[];
  readonly selectedId: string | null;
  readonly origin: TemplateOrigin | null;
  readonly edited: boolean;
  readonly tiers: readonly Tier[];
  readonly nextPathId: number;
}

export interface PaylineHistory<Tier extends PaylineTier = PaylineTier> {
  readonly draft: PaylineDraft<Tier>;
  readonly past: readonly PaylineDraft<Tier>[];
}

export type PaylineAction =
  | { readonly type: "select"; readonly id: string }
  | { readonly type: "set-row"; readonly column: number; readonly row: number }
  | { readonly type: "direction"; readonly direction: PaylineDirection }
  | { readonly type: "add" | "remove" }
  | {
      readonly type: "resize";
      readonly dimensions: GridDimensions;
      readonly mode: PaylineMode;
    }
  | { readonly type: "replace-template"; readonly templateId: TemplateId };

type DimensionIssue =
  | "whole-dimensions"
  | "dimension-limit"
  | "cell-limit"
  | "lines-minimum"
  | "any-pays-minimum";
type EditError =
  | DimensionIssue
  | "line-limit"
  | "exhausted"
  | "last-line"
  | "invalid-cell"
  | "incompatible-template";

type ValidationIssue =
  | { readonly code: DimensionIssue | "no-lines" | "line-limit" }
  | {
      readonly code: "missing";
      readonly lineNumber: number;
      readonly column: number;
    }
  | {
      readonly code: "row";
      readonly lineNumber: number;
      readonly column: number;
      readonly row: number;
    }
  | { readonly code: "extra"; readonly lineNumber: number }
  | { readonly code: "duplicate"; readonly lineNumbers: readonly number[] };

const classicPaths =
  "22222 11111 33333 12321 32123 11233 33211 21112 23332 12221 32223 22122 22322 12121 32323 21212 23232 13131 31313 12333 32111 11123 33321 13231 31213"
    .split(" ")
    .map((path) => Array.from(path, (row) => Number(row) - 1));

export function dimensionIssue(
  { columns, rows }: GridDimensions,
  bounds: PaylineBounds,
  mode: PaylineMode,
): DimensionIssue | null {
  if (
    !Number.isSafeInteger(columns) ||
    !Number.isSafeInteger(rows) ||
    columns < 1 ||
    rows < 1
  )
    return "whole-dimensions";
  if (columns > bounds.maxColumns || rows > bounds.maxRows)
    return "dimension-limit";
  if (columns > Math.floor(bounds.maxCells / rows)) return "cell-limit";
  if (mode === "lines" && columns < 3) return "lines-minimum";
  if (mode === "any-pays" && columns * rows < 3) return "any-pays-minimum";
  return null;
}

export function availableTemplates(
  dimensions: GridDimensions,
  bounds: PaylineBounds,
): readonly PaylineTemplate[] {
  if (dimensionIssue(dimensions, bounds, "lines")) return [];
  const { columns, rows } = dimensions;
  const templates: PaylineTemplate[] = [];
  if (columns === 5 && rows === 3) {
    if (bounds.maxLines >= 25)
      templates.push({
        id: "classic",
        label: "Classic · 25 lines",
        paths: classicPaths,
      });
    if (bounds.maxLines >= 10)
      templates.push({
        id: "essentials",
        label: "Essentials · 10 lines",
        paths: classicPaths.slice(0, 10),
      });
  }
  if (rows <= bounds.maxLines) {
    templates.push({
      id: "straight",
      label: `Straight · ${rows} ${rows === 1 ? "line" : "lines"}`,
      paths:
        columns === 5 && rows === 3
          ? classicPaths.slice(0, 3)
          : Array.from({ length: rows }, (_, row) =>
              Array.from({ length: columns }, () => row),
            ),
    });
  }
  return templates;
}

function withTemplate<Tier extends PaylineTier>(
  draft: PaylineDraft<Tier>,
  template: PaylineTemplate,
  selectedIndex = 0,
): PaylineDraft<Tier> {
  const paths = template.paths.map((rows, index) => ({
    id: `line-${draft.nextPathId + index}`,
    rows: [...rows],
  }));
  return {
    ...draft,
    paths,
    selectedId: paths[selectedIndex]?.id ?? null,
    origin: { id: template.id, label: template.label },
    edited: false,
    nextPathId: draft.nextPathId + paths.length,
  };
}

export function createPaylineDraft<Tier extends PaylineTier = PaylineTier>(
  dimensions: GridDimensions,
  bounds: PaylineBounds,
  tiers: readonly Tier[] = [],
): PaylineDraft<Tier> {
  const draft: PaylineDraft<Tier> = {
    dimensions: { ...dimensions },
    direction: "left-to-right",
    paths: [],
    selectedId: null,
    origin: null,
    edited: false,
    tiers: [...tiers],
    nextPathId: 1,
  };
  const template = availableTemplates(dimensions, bounds)[0];
  return template
    ? withTemplate(draft, template, template.id === "classic" ? 3 : 0)
    : draft;
}

export function isGridRow(
  row: number | null | undefined,
  rowCount: number,
): row is number {
  return (
    typeof row === "number" &&
    Number.isInteger(row) &&
    row >= 0 &&
    row < rowCount
  );
}

export function affectedTierIds(draft: PaylineDraft): readonly string[] {
  const { columns, rows } = draft.dimensions;
  return draft.tiers
    .filter(
      ({ mode, minCount }) =>
        minCount > (mode === "lines" ? columns : columns * rows),
    )
    .map(({ id }) => id);
}

export function validatePaylines(
  draft: PaylineDraft,
  bounds: PaylineBounds,
): {
  readonly paths: readonly PaylinePath<number>[] | null;
  readonly issues: readonly ValidationIssue[];
} {
  const { columns, rows } = draft.dimensions;
  const dimensionError = dimensionIssue(draft.dimensions, bounds, "lines");
  const issues: ValidationIssue[] = [];
  if (dimensionError) issues.push({ code: dimensionError });
  if (draft.paths.length === 0) issues.push({ code: "no-lines" });
  if (draft.paths.length > bounds.maxLines) issues.push({ code: "line-limit" });
  if (dimensionError && dimensionError !== "lines-minimum")
    return { paths: null, issues };

  const validPaths: PaylinePath<number>[] = [];
  const byRows = new Map<string, number[]>();
  draft.paths.forEach((path, index) => {
    const lineNumber = index + 1;
    if (path.rows.length > columns) issues.push({ code: "extra", lineNumber });
    const coordinates: number[] = [];
    for (let column = 0; column < columns; column++) {
      const row = path.rows[column];
      if (row == null) issues.push({ code: "missing", lineNumber, column });
      else if (!isGridRow(row, rows))
        issues.push({ code: "row", lineNumber, column, row });
      else coordinates.push(row);
    }
    if (coordinates.length === columns && path.rows.length === columns) {
      const key = coordinates.join(",");
      const duplicates = byRows.get(key);
      if (duplicates) duplicates.push(lineNumber);
      else byRows.set(key, [lineNumber]);
      validPaths.push({ id: path.id, rows: coordinates });
    }
  });
  for (const lineNumbers of byRows.values()) {
    if (lineNumbers.length > 1) issues.push({ code: "duplicate", lineNumbers });
  }
  return { paths: issues.length ? null : validPaths, issues };
}

export function nextAvailablePath(
  draft: PaylineDraft,
  bounds: PaylineBounds,
): readonly number[] | null {
  const { columns, rows } = draft.dimensions;
  if (
    draft.paths.length >= bounds.maxLines ||
    dimensionIssue(draft.dimensions, bounds, "lines")
  )
    return null;
  const taken = new Set(draft.paths.map((path) => path.rows.join(",")));
  if (columns === 5 && rows === 3) {
    const preset = classicPaths.find((path) => !taken.has(path.join(",")));
    if (preset) return [...preset];
  }
  const candidate = Array.from({ length: columns }, () => 0);
  // Each iteration consumes a distinct occupied path, or wraps when the grid is exhausted.
  while (taken.has(candidate.join(","))) {
    let column = columns - 1;
    while (column >= 0 && candidate[column] === rows - 1) {
      candidate[column] = 0;
      column--;
    }
    if (column < 0) return null;
    candidate[column] = (candidate[column] ?? 0) + 1;
  }
  return candidate;
}

export function editPaylines<Tier extends PaylineTier>(
  history: PaylineHistory<Tier>,
  action: PaylineAction,
  bounds: PaylineBounds,
): {
  readonly history: PaylineHistory<Tier>;
  readonly error: EditError | null;
  readonly affectedTierIds: readonly string[];
} {
  const { draft, past } = history;
  const selectedIndex = draft.paths.findIndex(
    ({ id }) => id === draft.selectedId,
  );
  const selected = draft.paths[selectedIndex];
  const unchanged = (error: EditError | null = null) => ({
    history,
    error,
    affectedTierIds: affectedTierIds(draft),
  });
  const save = (next: PaylineDraft<Tier>) => ({
    history: { draft: next, past: [...past, draft] },
    error: null,
    affectedTierIds: affectedTierIds(next),
  });

  switch (action.type) {
    case "select":
      return action.id !== draft.selectedId &&
        draft.paths.some(({ id }) => id === action.id)
        ? {
            ...unchanged(),
            history: { draft: { ...draft, selectedId: action.id }, past },
          }
        : unchanged();
    case "direction":
      return action.direction === draft.direction
        ? unchanged()
        : save({ ...draft, direction: action.direction });
    case "set-row": {
      const { column, row } = action;
      if (
        !selected ||
        !isGridRow(column, draft.dimensions.columns) ||
        !isGridRow(row, draft.dimensions.rows)
      )
        return unchanged("invalid-cell");
      if (selected.rows[column] === row) return unchanged();
      const rows = Array.from(
        { length: draft.dimensions.columns },
        (_, index) => (index === column ? row : (selected.rows[index] ?? null)),
      );
      return save({
        ...draft,
        edited: true,
        paths: draft.paths.map((path) =>
          path === selected ? { ...path, rows } : path,
        ),
      });
    }
    case "add": {
      if (draft.paths.length >= bounds.maxLines) return unchanged("line-limit");
      const invalidDimensions = dimensionIssue(
        draft.dimensions,
        bounds,
        "lines",
      );
      if (invalidDimensions) return unchanged(invalidDimensions);
      const rows = nextAvailablePath(draft, bounds);
      if (!rows) return unchanged("exhausted");
      const id = `line-${draft.nextPathId}`;
      return save({
        ...draft,
        edited: true,
        paths: [...draft.paths, { id, rows }],
        selectedId: id,
        nextPathId: draft.nextPathId + 1,
      });
    }
    case "remove": {
      if (draft.paths.length <= 1) return unchanged("last-line");
      if (!selected) return unchanged();
      const paths = draft.paths.filter((path) => path !== selected);
      return save({
        ...draft,
        edited: true,
        paths,
        selectedId: paths[Math.max(0, selectedIndex - 1)]?.id ?? null,
      });
    }
    case "resize": {
      const { dimensions, mode } = action;
      const error = dimensionIssue(dimensions, bounds, mode);
      if (error) return unchanged(error);
      if (
        dimensions.columns === draft.dimensions.columns &&
        dimensions.rows === draft.dimensions.rows
      )
        return unchanged();
      // Keep cropped-out row values for repair. Cropped-out columns are restored by Undo.
      const paths = draft.paths.map((path) => ({
        ...path,
        rows: Array.from(
          { length: dimensions.columns },
          (_, column) => path.rows[column] ?? null,
        ),
      }));
      return save({
        ...draft,
        dimensions: { ...dimensions },
        paths,
        edited: true,
      });
    }
    case "replace-template": {
      const template = availableTemplates(draft.dimensions, bounds).find(
        ({ id }) => id === action.templateId,
      );
      return template
        ? save(withTemplate(draft, template))
        : unchanged("incompatible-template");
    }
  }
}

export function undoPaylines<Tier extends PaylineTier>(
  history: PaylineHistory<Tier>,
): PaylineHistory<Tier> {
  const draft = history.past.at(-1);
  return draft ? { draft, past: history.past.slice(0, -1) } : history;
}
