/**
 * Fail-closed SVG validator matching the canonical form that
 * `crates/emotiona-export/src/visual_kit/svg.rs` writes. Rust sanitizes uploads;
 * an archive must already hold the sanitized bytes. This parser therefore has no
 * stripping rules: a BOM, XML declaration, comment, or metadata element is an
 * error, and the parsed tree must serialize back to the exact input bytes.
 */

import { decodeUtf8Strict } from "./canonical-json.js";
import {
  VisualKitError,
  checkAssetSize,
  checkDimensions,
  type AssetDimensions,
} from "./visual-kit-bounds.js";

const MAX_SVG_DEPTH = 16;
const MAX_SVG_ELEMENTS = 512;
const MAX_SVG_ATTRS = 32;
const MAX_VIEWBOX_COORD = 4096;
const MAX_NUMBER_ABS = 1_000_000;
const MAX_NUMBER_CHARS = 32;
const MAX_POINTS_NUMBERS = 4096;
const MAX_DASHARRAY_ENTRIES = 64;
const MAX_TRANSFORM_FUNCTIONS = 32;
const SVG_XMLNS = "http://www.w3.org/2000/svg";

const SHAPE_TAGS = [
  "path",
  "circle",
  "ellipse",
  "rect",
  "line",
  "polyline",
  "polygon",
] as const;
const SVG_TAGS = [
  "svg",
  "g",
  "defs",
  "clipPath",
  "mask",
  ...SHAPE_TAGS,
  "linearGradient",
  "radialGradient",
  "stop",
] as const;
type SvgTag = (typeof SVG_TAGS)[number];

const ALLOWED_TAGS: ReadonlySet<string> = new Set(SVG_TAGS);
const PRESENTATION_TAGS: ReadonlySet<SvgTag> = new Set<SvgTag>([
  "svg",
  "g",
  "mask",
  ...SHAPE_TAGS,
]);
const TRANSFORM_TAGS: ReadonlySet<SvgTag> = new Set<SvgTag>([
  "g",
  "clipPath",
  "mask",
  ...SHAPE_TAGS,
]);

function isSvgTag(name: string): name is SvgTag {
  return ALLOWED_TAGS.has(name);
}

interface SvgNode {
  readonly tag: SvgTag;
  attrs: Map<string, string>;
  readonly children: number[];
}

type RefKind = "paint" | "clip-path" | "mask";

const REF_TARGETS: Readonly<Record<RefKind, readonly SvgTag[]>> = {
  paint: ["linearGradient", "radialGradient"],
  "clip-path": ["clipPath"],
  mask: ["mask"],
};

interface RefEdge {
  readonly from: number;
  readonly targetId: string;
  readonly kind: RefKind;
}

function invalidSvg(reason: string): VisualKitError {
  return new VisualKitError(`invalid SVG artwork: ${reason}`);
}

/** Quote untrusted text in an error without echoing an unbounded value. */
function quote(value: string): string {
  return value.length <= 64 ? `'${value}'` : `'${value.slice(0, 64)}...'`;
}

// ---------------------------------------------------------------------------
// Rust-equivalent text helpers
// ---------------------------------------------------------------------------

/** Rust `u8::is_ascii_whitespace`. */
function isAsciiSpace(code: number): boolean {
  return (
    code === 0x20 ||
    code === 0x09 ||
    code === 0x0a ||
    code === 0x0c ||
    code === 0x0d
  );
}

const WHITE_SPACE_RE = /^\p{White_Space}$/u;

/**
 * Rust `str::trim`, which uses the Unicode `White_Space` property. JavaScript
 * `trim` differs: it also removes U+FEFF and keeps U+0085.
 */
export function trimRust(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && WHITE_SPACE_RE.test(value[start]!)) {
    start += 1;
  }
  while (end > start && WHITE_SPACE_RE.test(value[end - 1]!)) {
    end -= 1;
  }
  return value.slice(start, end);
}

/**
 * Rust `str::to_ascii_lowercase`. JavaScript `toLowerCase` also folds non-ASCII
 * letters, such as the Kelvin sign to `k`.
 */
function asciiLowercase(value: string): string {
  return value.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
}

/** C0 and C1 controls plus DEL. */
export function isControlCode(code: number): boolean {
  return code < 0x20 || (code >= 0x7f && code <= 0x9f);
}

// ---------------------------------------------------------------------------
// XML parsing
// ---------------------------------------------------------------------------

function decodeCharacterReference(digits: string, radix: 10 | 16): string {
  const valid = radix === 16 ? /^[0-9A-Fa-f]{1,6}$/ : /^[0-9]{1,7}$/;
  if (!valid.test(digits)) {
    throw invalidSvg("malformed XML numeric character reference");
  }
  const code = Number.parseInt(digits, radix);
  if (code > 0x10_ffff || (code >= 0xd800 && code <= 0xdfff)) {
    throw invalidSvg(
      "out-of-range or surrogate XML numeric character reference",
    );
  }
  if (isControlCode(code)) {
    throw invalidSvg("control XML numeric character references are forbidden");
  }
  return String.fromCodePoint(code);
}

function decodeAttributeValue(raw: string): string {
  const normalized = raw.replace(/[\t\n\r]/g, " ");
  let out = "";
  let cursor = 0;
  for (;;) {
    const amp = normalized.indexOf("&", cursor);
    if (amp === -1) {
      return out + normalized.slice(cursor);
    }
    const semi = normalized.indexOf(";", amp);
    if (semi === -1) {
      throw invalidSvg("unterminated XML entity reference");
    }
    out += normalized.slice(cursor, amp);
    const entity = normalized.slice(amp + 1, semi);
    if (entity.startsWith("#x")) {
      out += decodeCharacterReference(entity.slice(2), 16);
    } else if (entity.startsWith("#")) {
      out += decodeCharacterReference(entity.slice(1), 10);
    } else {
      switch (entity) {
        case "lt":
          out += "<";
          break;
        case "gt":
          out += ">";
          break;
        case "amp":
          out += "&";
          break;
        case "quot":
          out += '"';
          break;
        case "apos":
          out += "'";
          break;
        default:
          throw invalidSvg(`disallowed XML entity ${quote(entity)}`);
      }
    }
    cursor = semi + 1;
  }
}

class SvgParser {
  /** Elements in document order. The root is always index 0. */
  readonly nodes: SvgNode[] = [];
  private readonly src: string;
  private pos = 0;

  constructor(src: string) {
    this.src = src;
  }

  parseDocument(): void {
    this.parseElement(undefined, 1);
    this.skipSpace();
    if (this.pos !== this.src.length) {
      throw invalidSvg("unexpected trailing content after root </svg>");
    }
  }

  private startsWith(prefix: string): boolean {
    return this.src.startsWith(prefix, this.pos);
  }

  private skipSpace(): void {
    while (
      this.pos < this.src.length &&
      isAsciiSpace(this.src.charCodeAt(this.pos))
    ) {
      this.pos += 1;
    }
  }

  private expect(token: string, message: string): void {
    if (!this.startsWith(token)) {
      throw invalidSvg(message);
    }
    this.pos += token.length;
  }

  private parseName(): string {
    const pattern = /[A-Za-z_][A-Za-z0-9_.-]*/y;
    pattern.lastIndex = this.pos;
    const name = pattern.exec(this.src)?.[0];
    if (name === undefined) {
      throw invalidSvg("expected XML name");
    }
    this.pos += name.length;
    if (this.startsWith(":")) {
      throw invalidSvg(
        "namespace-prefixed elements and attributes are forbidden",
      );
    }
    return name;
  }

  /** Parse attributes up to the end of a start tag. */
  private parseAttributes(): {
    readonly attrs: Map<string, string>;
    readonly selfClosing: boolean;
  } {
    const attrs = new Map<string, string>();
    for (;;) {
      const before = this.pos;
      this.skipSpace();
      if (this.startsWith("/>")) {
        this.pos += 2;
        return { attrs, selfClosing: true };
      }
      if (this.startsWith(">")) {
        this.pos += 1;
        return { attrs, selfClosing: false };
      }
      if (this.pos === this.src.length) {
        throw invalidSvg("unterminated start tag");
      }
      if (this.pos === before) {
        throw invalidSvg("expected whitespace before attribute name");
      }
      if (attrs.size >= MAX_SVG_ATTRS) {
        throw invalidSvg(
          `element exceeds maximum of ${MAX_SVG_ATTRS} attributes`,
        );
      }
      const name = this.parseName();
      this.skipSpace();
      this.expect("=", "expected '=' after attribute name");
      this.skipSpace();
      const delimiter = this.src[this.pos];
      if (delimiter !== '"' && delimiter !== "'") {
        throw invalidSvg("expected quoted attribute value");
      }
      const end = this.src.indexOf(delimiter, this.pos + 1);
      if (end === -1) {
        throw invalidSvg("unterminated attribute value");
      }
      const raw = this.src.slice(this.pos + 1, end);
      if (raw.includes("<")) {
        throw invalidSvg("unescaped '<' is forbidden in attribute values");
      }
      if (attrs.has(name)) {
        throw invalidSvg(`duplicate attribute ${quote(name)}`);
      }
      attrs.set(name, decodeAttributeValue(raw));
      this.pos = end + 1;
    }
  }

  private parseElement(parent: SvgTag | undefined, depth: number): number {
    if (depth > MAX_SVG_DEPTH) {
      throw invalidSvg(`SVG nesting depth exceeds maximum ${MAX_SVG_DEPTH}`);
    }
    if (this.nodes.length >= MAX_SVG_ELEMENTS) {
      throw invalidSvg(`SVG element count exceeds maximum ${MAX_SVG_ELEMENTS}`);
    }
    if (this.startsWith("<!") || this.startsWith("<?")) {
      throw invalidSvg(
        "comments, DTD, ENTITY, CDATA, and processing instructions are forbidden in archives",
      );
    }
    this.expect("<", "expected an XML element");
    const tag = this.parseName();
    if (!isSvgTag(tag)) {
      throw invalidSvg(`disallowed SVG element <${tag.slice(0, 64)}>`);
    }
    if ((parent === undefined) !== (tag === "svg")) {
      throw invalidSvg(
        parent === undefined
          ? "SVG root element must be <svg>"
          : "nested <svg> elements are forbidden",
      );
    }
    if (
      tag === "stop" &&
      parent !== "linearGradient" &&
      parent !== "radialGradient"
    ) {
      throw invalidSvg(
        "<stop> is only allowed inside <linearGradient> or <radialGradient>",
      );
    }
    const { attrs, selfClosing } = this.parseAttributes();
    const index = this.nodes.length;
    const children: number[] = [];
    this.nodes.push({ tag, attrs, children });
    if (selfClosing) {
      return index;
    }
    for (;;) {
      this.skipSpace();
      if (this.startsWith("</")) {
        this.pos += 2;
        if (this.parseName() !== tag) {
          throw invalidSvg(`mismatched closing tag for <${tag}>`);
        }
        this.skipSpace();
        this.expect(">", "expected '>' to close end tag");
        return index;
      }
      if (this.pos === this.src.length) {
        throw invalidSvg(`unclosed element <${tag}>`);
      }
      if (!this.startsWith("<")) {
        throw invalidSvg(`text content is forbidden inside <${tag}>`);
      }
      children.push(this.parseElement(tag, depth + 1));
    }
  }
}

// ---------------------------------------------------------------------------
// Number grammar
// ---------------------------------------------------------------------------

const NUMBER_PATTERN = String.raw`[+-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?`;
const WHOLE_NUMBER_RE = new RegExp(`^${NUMBER_PATTERN}$`);

function parseFiniteNumber(value: string): number {
  if (value.length > MAX_NUMBER_CHARS || !WHOLE_NUMBER_RE.test(value)) {
    throw invalidSvg(`invalid SVG number ${quote(value)}`);
  }
  const parsed = Number(value);
  if (!(Math.abs(parsed) <= MAX_NUMBER_ABS)) {
    throw invalidSvg(`SVG number ${quote(value)} exceeds bounds`);
  }
  return parsed;
}

/** Cursor over path data and whitespace/comma-separated number lists. */
class NumberCursor {
  private readonly src: string;
  private readonly numberRe = new RegExp(NUMBER_PATTERN, "y");
  private pos = 0;

  constructor(src: string) {
    this.src = src;
  }

  /** Skip whitespace, then report whether the input is exhausted. */
  atEnd(): boolean {
    this.skipSpace();
    return this.pos === this.src.length;
  }

  skipSpace(): void {
    while (
      this.pos < this.src.length &&
      isAsciiSpace(this.src.charCodeAt(this.pos))
    ) {
      this.pos += 1;
    }
  }

  skipSeparator(): void {
    this.skipSpace();
    if (this.src[this.pos] === ",") {
      this.pos += 1;
      this.skipSpace();
      if (this.src[this.pos] === ",") {
        throw invalidSvg("unexpected duplicate comma");
      }
    }
  }

  /** Next path command letter, or `undefined` without moving past anything else. */
  command(): string | undefined {
    this.skipSpace();
    const letter = this.src[this.pos];
    if (letter === undefined || !/^[MmLlHhVvCcSsQqTtAaZz]$/.test(letter)) {
      return undefined;
    }
    this.pos += 1;
    return letter;
  }

  /** Move past a separator when another number follows it. */
  nextNumberFollows(): boolean {
    const start = this.pos;
    this.skipSpace();
    if (this.src[this.pos] === ",") {
      this.pos += 1;
      this.skipSpace();
    }
    if (/^[0-9+.-]$/.test(this.src[this.pos] ?? "")) {
      return true;
    }
    this.pos = start;
    return false;
  }

  number(): number {
    this.skipSpace();
    this.numberRe.lastIndex = this.pos;
    const token = this.numberRe.exec(this.src)?.[0];
    if (token === undefined) {
      throw invalidSvg("expected a finite number");
    }
    this.pos += token.length;
    return parseFiniteNumber(token);
  }

  flag(): void {
    this.skipSpace();
    const digit = this.src[this.pos];
    if (digit !== "0" && digit !== "1") {
      throw invalidSvg("expected arc flag '0' or '1' in SVG path d");
    }
    this.pos += 1;
  }
}

function parseNumberList(value: string, maxCount: number): number[] {
  const cursor = new NumberCursor(value);
  const numbers: number[] = [];
  while (!cursor.atEnd()) {
    if (numbers.length > 0) {
      cursor.skipSeparator();
    }
    if (numbers.length >= maxCount) {
      throw invalidSvg("SVG number list exceeds allowed length");
    }
    numbers.push(cursor.number());
  }
  return numbers;
}

// ---------------------------------------------------------------------------
// Attribute values, already trimmed by `normalizeTree`
// ---------------------------------------------------------------------------

type ValueCheck = (value: string) => void;

function oneOf(...allowed: readonly string[]): ValueCheck {
  return (value) => {
    if (!allowed.includes(value)) {
      throw invalidSvg(`disallowed value ${quote(value)}`);
    }
  };
}

function checkUnitInterval(value: string): void {
  const isPercent = value.endsWith("%");
  const parsed = parseFiniteNumber(isPercent ? value.slice(0, -1) : value);
  if (!(parsed >= 0 && parsed <= (isPercent ? 100 : 1))) {
    throw invalidSvg(`${quote(value)} must be in 0..=1 or 0%..=100%`);
  }
}

function checkLength(value: string): number {
  const unit = value.endsWith("px") ? 2 : value.endsWith("%") ? 1 : 0;
  return parseFiniteNumber(value.slice(0, value.length - unit));
}

function checkNonNegativeLength(value: string): void {
  if (checkLength(value) < 0) {
    throw invalidSvg(`length ${quote(value)} must be non-negative`);
  }
}

function checkRgbArguments(args: string, hasAlpha: boolean): void {
  const parts = args.split(",").map(trimRust);
  if (parts.length !== (hasAlpha ? 4 : 3)) {
    throw invalidSvg("invalid rgb/rgba channel count");
  }
  for (const channel of parts.slice(0, 3)) {
    const valid = channel.endsWith("%")
      ? isPercentage(channel)
      : /^[0-9]+$/.test(channel) && Number(channel) <= 255;
    if (!valid) {
      throw invalidSvg("rgb channels must be 0..=255 or 0%..=100%");
    }
  }
  if (hasAlpha) {
    checkUnitInterval(parts[3]!);
  }
}

function isPercentage(value: string): boolean {
  const parsed = parseFiniteNumber(value.slice(0, -1));
  return parsed >= 0 && parsed <= 100;
}

function checkColor(value: string): void {
  if (value.startsWith("#")) {
    if (!/^#(?:[0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/.test(value)) {
      throw invalidSvg(`invalid hex color ${quote(value)}`);
    }
    return;
  }
  const lower = asciiLowercase(value);
  if (lower === "currentcolor" || CSS_NAMED_COLORS.has(lower)) {
    return;
  }
  for (const prefix of ["rgb(", "rgba("]) {
    if (lower.startsWith(prefix) && lower.endsWith(")")) {
      checkRgbArguments(lower.slice(prefix.length, -1), prefix === "rgba(");
      return;
    }
  }
  throw invalidSvg(`disallowed or invalid color ${quote(value)}`);
}

function checkDashArray(value: string): void {
  if (value === "none") {
    return;
  }
  // Entries are separated by whitespace with at most one comma between them.
  const entries = value.split(/[ \t\n\f\r]*,[ \t\n\f\r]*|[ \t\n\f\r]+/);
  if (entries.length > MAX_DASHARRAY_ENTRIES) {
    throw invalidSvg("stroke-dasharray exceeds maximum entry count");
  }
  entries.forEach(checkNonNegativeLength);
}

function checkPaintOrder(value: string): void {
  if (value === "normal") {
    return;
  }
  const tokens = splitAsciiSpace(value);
  if (
    tokens.length === 0 ||
    new Set(tokens).size !== tokens.length ||
    !tokens.every((token) => ["fill", "stroke", "markers"].includes(token))
  ) {
    throw invalidSvg("invalid paint-order value");
  }
}

function splitAsciiSpace(value: string): string[] {
  return value.split(/[ \t\n\f\r]+/).filter((token) => token !== "");
}

function checkPreserveAspectRatio(value: string): void {
  const [align, meetOrSlice, ...rest] = splitAsciiSpace(value);
  const valid =
    rest.length === 0 &&
    (align === "none"
      ? meetOrSlice === undefined
      : /^x(?:Min|Mid|Max)Y(?:Min|Mid|Max)$/.test(align ?? "") &&
        [undefined, "meet", "slice"].includes(meetOrSlice));
  if (!valid) {
    throw invalidSvg("invalid preserveAspectRatio value");
  }
}

function checkPoints(value: string): void {
  const count = parseNumberList(value, MAX_POINTS_NUMBERS).length;
  if (count < 2 || count % 2 !== 0) {
    throw invalidSvg(
      "points attribute must contain an even number of >= 2 coordinates",
    );
  }
}

const TRANSFORM_ARITIES: ReadonlyMap<string, readonly number[]> = new Map([
  ["translate", [1, 2]],
  ["scale", [1, 2]],
  ["rotate", [1, 3]],
  ["skewX", [1]],
  ["skewY", [1]],
  ["matrix", [6]],
]);

function checkTransform(value: string): void {
  // The second whitespace run only follows a comma, which keeps matching linear.
  const call =
    /[ \t\n\f\r]*(?:(,)[ \t\n\f\r]*)?([A-Za-z]+)[ \t\n\f\r]*\(([^)]*)\)/y;
  let count = 0;
  while (call.lastIndex < value.length) {
    const match = call.exec(value);
    const separator = match?.[1];
    const arities = TRANSFORM_ARITIES.get(match?.[2] ?? "");
    if (arities === undefined || (count === 0 && separator !== undefined)) {
      throw invalidSvg("invalid or disallowed transform function");
    }
    if (!arities.includes(parseNumberList(match?.[3] ?? "", 6).length)) {
      throw invalidSvg("invalid argument count for transform function");
    }
    count += 1;
    if (count > MAX_TRANSFORM_FUNCTIONS) {
      throw invalidSvg(
        `transform list exceeds maximum ${MAX_TRANSFORM_FUNCTIONS} functions`,
      );
    }
  }
}

/** Numbers taken by one repetition of each path command. */
const PATH_ARITIES: ReadonlyMap<string, number> = new Map([
  ["h", 1],
  ["v", 1],
  ["m", 2],
  ["l", 2],
  ["t", 2],
  ["s", 4],
  ["q", 4],
  ["c", 6],
]);

function readArc(cursor: NumberCursor): void {
  const rx = cursor.number();
  cursor.skipSeparator();
  const ry = cursor.number();
  if (rx < 0 || ry < 0) {
    throw invalidSvg("SVG arc radii rx/ry must be non-negative");
  }
  cursor.skipSeparator();
  cursor.number(); // x-axis-rotation
  cursor.skipSeparator();
  cursor.flag(); // large-arc-flag
  cursor.skipSeparator();
  cursor.flag(); // sweep-flag
  for (let i = 0; i < 2; i += 1) {
    cursor.skipSeparator();
    cursor.number(); // x, y
  }
}

function readCoordinates(cursor: NumberCursor, count: number): void {
  for (let i = 0; i < count; i += 1) {
    if (i > 0) {
      cursor.skipSeparator();
    }
    cursor.number();
  }
}

function checkPathData(value: string): void {
  const cursor = new NumberCursor(value);
  let isFirst = true;
  while (!cursor.atEnd()) {
    const command = cursor.command()?.toLowerCase();
    if (command === undefined || (isFirst && command !== "m")) {
      throw invalidSvg(
        isFirst
          ? "SVG path d must start with 'M' or 'm'"
          : "unexpected token in SVG path d",
      );
    }
    isFirst = false;
    if (command === "z") {
      continue;
    }
    do {
      if (command === "a") {
        readArc(cursor);
      } else {
        readCoordinates(cursor, PATH_ARITIES.get(command)!);
      }
    } while (cursor.nextNumberFollows());
  }
}

function parseLocalReference(value: string): string {
  const id = /^url\(#([A-Za-z][A-Za-z0-9_-]{0,63})\)$/.exec(value)?.[1];
  if (id === undefined) {
    throw invalidSvg(
      `invalid reference ${quote(value)}; expected local url(#id)`,
    );
  }
  return id;
}

const FORBIDDEN_URI_PATTERNS = [
  "data:",
  "javascript:",
  "vbscript:",
  // Also covers `http://` and `https://`.
  "//",
] as const;

function rejectForbiddenUri(value: string): void {
  // Removing whitespace only joins characters, so this also finds plain matches.
  const compact = asciiLowercase(value).replace(/[ \t\n\f\r]/g, "");
  for (const pattern of FORBIDDEN_URI_PATTERNS) {
    if (compact.includes(pattern)) {
      throw invalidSvg(`forbidden URI pattern '${pattern}' in SVG attribute`);
    }
  }
}

// ---------------------------------------------------------------------------
// Attribute allowlist
// ---------------------------------------------------------------------------

const checkUnits = oneOf("userSpaceOnUse", "objectBoundingBox");

const PRESENTATION_CHECKS: ReadonlyMap<string, ValueCheck> = new Map<
  string,
  ValueCheck
>([
  ["opacity", checkUnitInterval],
  ["fill-opacity", checkUnitInterval],
  ["stroke-opacity", checkUnitInterval],
  ["fill-rule", oneOf("nonzero", "evenodd")],
  ["clip-rule", oneOf("nonzero", "evenodd")],
  ["stroke-width", checkNonNegativeLength],
  ["stroke-linecap", oneOf("butt", "round", "square")],
  ["stroke-linejoin", oneOf("miter", "round", "bevel")],
  [
    "stroke-miterlimit",
    (value) => {
      const limit = parseFiniteNumber(value);
      if (!(limit >= 1 && limit <= 1000)) {
        throw invalidSvg("stroke-miterlimit must be in 1..=1000");
      }
    },
  ],
  ["stroke-dasharray", checkDashArray],
  ["stroke-dashoffset", checkLength],
  ["color", checkColor],
  ["visibility", oneOf("visible", "hidden", "collapse")],
  ["display", oneOf("inline", "block", "none")],
  ["vector-effect", oneOf("none", "non-scaling-stroke")],
  [
    "shape-rendering",
    oneOf("auto", "optimizeSpeed", "crispEdges", "geometricPrecision"),
  ],
  ["paint-order", checkPaintOrder],
]);

function checkPathLength(value: string): void {
  if (parseFiniteNumber(value) < 0) {
    throw invalidSvg("pathLength must be non-negative");
  }
}

const GRADIENT_CHECKS = {
  gradientUnits: checkUnits,
  gradientTransform: checkTransform,
  spreadMethod: oneOf("pad", "reflect", "repeat"),
} as const;
const END_POINT_CHECKS = {
  x1: checkLength,
  y1: checkLength,
  x2: checkLength,
  y2: checkLength,
} as const;

/** Attributes each element accepts beyond the shared groups above. */
const ELEMENT_CHECKS: ReadonlyMap<
  SvgTag,
  ReadonlyMap<string, ValueCheck>
> = new Map(
  (
    [
      ["svg", { preserveAspectRatio: checkPreserveAspectRatio }],
      ["clipPath", { clipPathUnits: checkUnits }],
      [
        "mask",
        {
          maskUnits: checkUnits,
          maskContentUnits: checkUnits,
          x: checkLength,
          y: checkLength,
          width: checkNonNegativeLength,
          height: checkNonNegativeLength,
        },
      ],
      ["path", { d: checkPathData, pathLength: checkPathLength }],
      [
        "circle",
        {
          cx: checkLength,
          cy: checkLength,
          r: checkNonNegativeLength,
          pathLength: checkPathLength,
        },
      ],
      [
        "ellipse",
        {
          cx: checkLength,
          cy: checkLength,
          rx: checkNonNegativeLength,
          ry: checkNonNegativeLength,
          pathLength: checkPathLength,
        },
      ],
      [
        "rect",
        {
          x: checkLength,
          y: checkLength,
          width: checkNonNegativeLength,
          height: checkNonNegativeLength,
          rx: checkNonNegativeLength,
          ry: checkNonNegativeLength,
          pathLength: checkPathLength,
        },
      ],
      ["line", { ...END_POINT_CHECKS, pathLength: checkPathLength }],
      ["polyline", { points: checkPoints, pathLength: checkPathLength }],
      ["polygon", { points: checkPoints, pathLength: checkPathLength }],
      ["linearGradient", { ...END_POINT_CHECKS, ...GRADIENT_CHECKS }],
      [
        "radialGradient",
        {
          cx: checkLength,
          cy: checkLength,
          fx: checkLength,
          fy: checkLength,
          r: checkNonNegativeLength,
          fr: checkNonNegativeLength,
          ...GRADIENT_CHECKS,
        },
      ],
      [
        "stop",
        {
          offset: checkUnitInterval,
          "stop-opacity": checkUnitInterval,
          "stop-color": checkColor,
        },
      ],
    ] as readonly (readonly [SvgTag, Readonly<Record<string, ValueCheck>>])[]
  ).map(([tag, checks]) => [tag, new Map(Object.entries(checks))]),
);

/** Check one attribute, returning the `url(#id)` reference it makes, if any. */
function checkAttribute(
  tag: SvgTag,
  name: string,
  value: string,
): Omit<RefEdge, "from"> | undefined {
  if (TRANSFORM_TAGS.has(tag)) {
    if (name === "transform") {
      checkTransform(value);
      return undefined;
    }
    if (name === "clip-path" || (name === "mask" && tag !== "clipPath")) {
      return value === "none"
        ? undefined
        : { targetId: parseLocalReference(value), kind: name };
    }
  }
  if (PRESENTATION_TAGS.has(tag)) {
    if (name === "fill" || name === "stroke") {
      if (value.startsWith("url(")) {
        return { targetId: parseLocalReference(value), kind: "paint" };
      }
      if (value !== "none") {
        checkColor(value);
      }
      return undefined;
    }
    const check = PRESENTATION_CHECKS.get(name);
    if (check !== undefined) {
      check(value);
      return undefined;
    }
  }
  const check = ELEMENT_CHECKS.get(tag)?.get(name);
  if (check === undefined) {
    throw invalidSvg(`attribute ${quote(name)} is not allowed on <${tag}>`);
  }
  check(value);
  return undefined;
}

// ---------------------------------------------------------------------------
// Root dimensions
// ---------------------------------------------------------------------------

interface ViewBox {
  readonly minX: number;
  readonly minY: number;
  readonly width: number;
  readonly height: number;
}

function parseViewBox(value: string): ViewBox {
  const numbers = parseNumberList(value, 4);
  if (numbers.length !== 4) {
    throw invalidSvg("viewBox must contain exactly 4 finite numbers");
  }
  const [minX, minY, width, height] = numbers as [
    number,
    number,
    number,
    number,
  ];
  if (
    Math.abs(minX) > MAX_VIEWBOX_COORD ||
    Math.abs(minY) > MAX_VIEWBOX_COORD ||
    !(width > 0 && width <= MAX_VIEWBOX_COORD) ||
    !(height > 0 && height <= MAX_VIEWBOX_COORD)
  ) {
    throw invalidSvg(
      "viewBox must have min-x/min-y in [-4096, 4096] and 0 < width, height <= 4096",
    );
  }
  return { minX, minY, width, height };
}

/**
 * Explicit root size in pixels. Canonical bytes always state both sizes, so the
 * sizes Rust derives for uploads (`100%`, or missing) never appear here.
 */
function parseRootLength(value: string): number {
  return parseFiniteNumber(value.endsWith("px") ? value.slice(0, -2) : value);
}

/** Rust `format_svg_number`: positional decimals, or exponent form when long. */
function formatSvgNumber(value: number): string {
  if (Number.isInteger(value)) {
    return String(value === 0 ? 0 : value);
  }
  const exponential = value.toExponential().replace("e+", "e");
  const match = /^(-?)([0-9])(?:\.([0-9]+))?e(-?[0-9]+)$/.exec(exponential)!;
  const exponent = Number(match[4]);
  if (exponent >= 0) {
    return String(value);
  }
  const positional = `${match[1]!}0.${"0".repeat(-exponent - 1)}${match[2]!}${match[3] ?? ""}`;
  return positional.length <= 32 ? positional : exponential;
}

// ---------------------------------------------------------------------------
// Tree validation and serialization
// ---------------------------------------------------------------------------

/** Validate and trim every attribute, resolve references, and size the root. */
function normalizeTree(nodes: readonly SvgNode[]): AssetDimensions {
  const nodeById = new Map<string, number>();
  const edges: RefEdge[] = [];
  let viewBox: ViewBox | undefined;
  let width: number | undefined;
  let height: number | undefined;

  nodes.forEach((node, index) => {
    const normalized = new Map<string, string>();
    for (const [name, raw] of node.attrs) {
      const value = trimRust(raw);
      if (name === "xmlns") {
        if (node.tag !== "svg" || value !== SVG_XMLNS) {
          throw invalidSvg(`xmlns must be ${SVG_XMLNS} on the root <svg> only`);
        }
        continue;
      }
      if (/^on/i.test(name)) {
        throw invalidSvg(`event handler attribute ${quote(name)} is forbidden`);
      }
      if (name === "style" || name === "href") {
        throw invalidSvg(`attribute ${quote(name)} is forbidden`);
      }
      rejectForbiddenUri(value);
      if (name === "id") {
        if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value)) {
          throw invalidSvg(`invalid SVG id ${quote(value)}`);
        }
        if (nodeById.has(value)) {
          throw invalidSvg(`duplicate SVG id ${quote(value)}`);
        }
        nodeById.set(value, index);
      } else if (node.tag === "svg" && name === "viewBox") {
        viewBox = parseViewBox(value);
        continue;
      } else if (node.tag === "svg" && name === "width") {
        width = parseRootLength(value);
        continue;
      } else if (node.tag === "svg" && name === "height") {
        height = parseRootLength(value);
        continue;
      } else {
        const reference = checkAttribute(node.tag, name, value);
        if (reference !== undefined) {
          edges.push({ ...reference, from: index });
        }
      }
      normalized.set(name, value);
    }
    node.attrs = normalized;
  });

  const root = nodes[0]!;
  if (viewBox === undefined || width === undefined || height === undefined) {
    throw invalidSvg(
      "canonical root <svg> requires explicit viewBox, width, and height",
    );
  }
  checkDimensions(width, height);
  const size = { width: Math.round(width), height: Math.round(height) };
  const { minX, minY, width: boxWidth, height: boxHeight } = viewBox;
  root.attrs.set("xmlns", SVG_XMLNS);
  root.attrs.set(
    "viewBox",
    [minX, minY, boxWidth, boxHeight].map(formatSvgNumber).join(" "),
  );
  root.attrs.set("width", String(size.width));
  root.attrs.set("height", String(size.height));

  checkReferences(nodes, nodeById, edges);
  return size;
}

function checkReferences(
  nodes: readonly SvgNode[],
  nodeById: ReadonlyMap<string, number>,
  edges: readonly RefEdge[],
): void {
  const graph = nodes.map((node) => [...node.children]);
  for (const { from, targetId, kind } of edges) {
    const target = nodeById.get(targetId);
    if (target === undefined) {
      throw invalidSvg(`unresolved local reference url(#${targetId})`);
    }
    const { tag } = nodes[target]!;
    if (!REF_TARGETS[kind].includes(tag)) {
      throw invalidSvg(
        `url(#${targetId}) points to <${tag}> which is invalid for this attribute`,
      );
    }
    graph[from]!.push(target);
  }

  // Depth-first search. An edge back into the active path closes a cycle. The
  // element cap bounds the recursion depth.
  const state = new Array<"active" | "done" | undefined>(graph.length);
  const visit = (index: number): void => {
    state[index] = "active";
    for (const next of graph[index]!) {
      if (state[next] === "active") {
        throw invalidSvg(
          "cyclic url(#id) reference detected across SVG elements",
        );
      }
      if (state[next] === undefined) {
        visit(next);
      }
    }
    state[index] = "done";
  };
  graph.forEach((_, index) => {
    if (state[index] === undefined) {
      visit(index);
    }
  });
}

const XML_ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  '"': "&quot;",
  "<": "&lt;",
  ">": "&gt;",
};

function serializeNode(nodes: readonly SvgNode[], index: number): string {
  const { tag, attrs, children } = nodes[index]!;
  // Attribute names are ASCII, so UTF-16 order equals Rust's byte order.
  const names = [...attrs.keys()].sort();
  const attributes = names
    .map((name) => {
      const value = attrs
        .get(name)!
        .replace(/[&"<>]/g, (char) => XML_ESCAPES[char]!);
      return ` ${name}="${value}"`;
    })
    .join("");
  if (children.length === 0) {
    return `<${tag}${attributes}/>`;
  }
  const body = children.map((child) => serializeNode(nodes, child)).join("");
  return `<${tag}${attributes}>${body}</${tag}>`;
}

/** Validate canonical sanitized SVG bytes and return their root dimensions. */
export function validateCanonicalSvg(bytes: Uint8Array): AssetDimensions {
  checkAssetSize(bytes);
  let text: string;
  try {
    text = decodeUtf8Strict(bytes);
  } catch {
    throw invalidSvg("SVG must be valid UTF-8");
  }
  if (text.startsWith("\ufeff")) {
    throw invalidSvg("a byte order mark is forbidden in archives");
  }
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (isControlCode(code) && code !== 9 && code !== 10 && code !== 13) {
      throw invalidSvg("SVG contains disallowed control characters");
    }
  }
  const parser = new SvgParser(text);
  parser.parseDocument();
  const size = normalizeTree(parser.nodes);
  // Strict UTF-8 decoding is lossless, so equal text means equal bytes.
  if (serializeNode(parser.nodes, 0) !== text) {
    throw invalidSvg("bytes are not in canonical sanitized form");
  }
  return size;
}

/** CSS Color 4 named colors plus `transparent`. */
const CSS_NAMED_COLORS: ReadonlySet<string> = new Set(
  `
  aliceblue antiquewhite aqua aquamarine azure beige bisque black
  blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse
  chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan
  darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta
  darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen
  darkslateblue darkslategray darkslategrey darkturquoise darkviolet
  deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite
  forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green
  greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender
  lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan
  lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon
  lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue
  lightyellow lime limegreen linen magenta maroon mediumaquamarine
  mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue
  mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream
  mistyrose moccasin navajowhite navy oldlace olive olivedrab orange
  orangered orchid palegoldenrod palegreen paleturquoise palevioletred
  papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red
  rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna
  silver skyblue slateblue slategray slategrey snow springgreen steelblue
  tan teal thistle tomato transparent turquoise violet wheat white
  whitesmoke yellow yellowgreen
`
    .trim()
    .split(/\s+/),
);
