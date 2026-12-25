import { memo } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { SignInCarouselScenes } from "./sign-in-carousel";
import { symbolVectors } from "./symbol-vectors";
import "./sign-in-story-scenes.css";

// One game runs through all five slides. Its three Diamonds pay 10×, so they
// belong to the 5–20× tier. Each tier is a tower and each floor is one point of
// RTP, so the skyline is the payout plan and always adds up to 96 floors.
//
// The artboard is 472 by 236, the shape of the phone stage. Scenery runs past
// every edge because wider and narrower stages show more of it.
const GROUND = 200;
const FLOOR = 3.4;
const TOWER = 42;
const PITCH = 66;
const FIRST_PLOT = 134;
const TOWER_DEPTH = 160;

const SEED = "#04812";

interface Tier {
  readonly label: string;
  /** RTP points before and after the edit in Targets. Both columns total 96. */
  readonly before: number;
  readonly plan: number;
  readonly locked?: boolean;
}

// Round chances 65, 15, 17, 2.5 and 0.5% become 65, 22.5, 8, 4 and 0.5%. With
// average pays of 0, 0.4, 2, 10 and 62× the hit rate stays 35% and RTP 96%.
export const STORY_TIERS: readonly Tier[] = [
  { label: "0×", before: 0, plan: 0, locked: true },
  { label: "<1×", before: 6, plan: 9 },
  { label: "1–5×", before: 34, plan: 16 },
  { label: "5–20×", before: 25, plan: 40 },
  { label: "20×+", before: 31, plan: 31, locked: true },
];
const LOW = 1;
const MIDDLE = 2;
const DIAMOND = 3;

const plotX = (tier: number) => FIRST_PLOT + tier * PITCH;
const roofY = (floors: number) => GROUND - floors * FLOOR;
const range = (length: number) => Array.from({ length }, (_, index) => index);

function vars(values: Record<string, string | number>): CSSProperties {
  return values;
}

/** Start and length of one step in a run of timed steps. */
const span = (times: readonly number[], step: number, end = 0) => {
  const at = times[step] ?? 0;
  return {
    "--at": `${at}s`,
    "--for": `${Math.max(0, (times[step + 1] ?? end) - at).toFixed(2)}s`,
  };
};

const REELS: readonly (readonly string[])[] = [
  ["🍋", "💎", "🔔"],
  ["⭐", "💎", "🍒"],
  ["🍒", "💎", "7️⃣"],
  ["🔔", "⭐", "🍋"],
  ["7️⃣", "🍒", "⭐"],
];
const FILLER = ["7️⃣", "🔔", "🍒", "🍋", "⭐", "🔔"] as const;
/** Offset by reel, so no row lines up while the reels wait to spin. */
const filler = (reel: number) =>
  FILLER.map((symbol, row) => FILLER[(row + reel * 5) % 6] ?? symbol);
const GLYPHS: Readonly<Record<string, string>> = {
  "🍋": "st-lemon",
  "💎": "st-diamond",
  "🔔": "st-bell",
  "⭐": "st-star",
  "🍒": "st-cherry",
  "7️⃣": "st-seven",
};
const symbolUse = (symbol: string) => <use href={`#${GLYPHS[symbol]}`} />;

// The stepped hills echo the payout skyline in Emotiona's landscape.
function ridge(base: number, height: number, phase: number) {
  let path = "M-220 260";
  for (let x = -220; x <= 700; x += 13) {
    const y =
      base -
      height * (0.5 + 0.5 * Math.sin(x / 71 + phase)) -
      height * 0.35 * Math.sin(x / 23 + phase * 2);
    path += `V${Math.round(y)}H${x + 13}`;
  }
  return `${path}V260Z`;
}

const STARS = range(64).map((index) => ({
  x: -210 + ((index * 197) % 900),
  y: -96 + ((index * 83) % 236),
  r: index % 7 === 0 ? 1.1 : 0.65,
  opacity: 0.25 + (index % 5) * 0.13,
}));

// Shared artwork. Scenes draw it with <use>, so each piece exists once.
const StoryArt = memo(function StoryArt() {
  return (
    <svg className="st-art" width="0" height="0" focusable="false">
      <defs>
        <linearGradient id="st-sky" x2="0" y2="1">
          <stop className="st-sky-0" />
          <stop className="st-sky-1" offset=".52" />
          <stop className="st-sky-2" offset=".7" />
          <stop className="st-sky-3" offset=".86" />
        </linearGradient>
        <radialGradient id="st-halo">
          <stop className="st-ice" stopOpacity=".5" />
          <stop className="st-ice" offset=".3" stopOpacity=".17" />
          <stop className="st-ice" offset="1" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="st-glow">
          <stop className="st-gem" stopOpacity=".8" />
          <stop className="st-gem" offset=".4" stopOpacity=".26" />
          <stop className="st-gem" offset="1" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="st-shadow">
          <stop className="st-dark" stopOpacity=".85" />
          <stop className="st-dark" offset="1" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="st-ray" x2="0" y1="1" y2="0">
          <stop className="st-ice" stopOpacity=".4" />
          <stop className="st-ice" offset="1" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="st-metal" x2="0" y2="1">
          <stop className="st-metal-0" />
          <stop className="st-metal-1" offset=".3" />
          <stop className="st-metal-2" offset="1" />
        </linearGradient>
        <linearGradient id="st-tile" x2="0" y2="1">
          <stop className="st-tile-0" />
          <stop className="st-tile-1" offset="1" />
        </linearGradient>
        {STORY_TIERS.map(({ label }, tier) => (
          <linearGradient
            key={label}
            id={`st-face-${tier}`}
            className={`st-tier-${tier}`}
            x2="0"
            y2="1"
          >
            <stop className="st-face-0" />
            <stop className="st-face-1" offset="1" />
          </linearGradient>
        ))}
        {/* Dark mullions over a lit face leave rows of windows. */}
        <filter id="st-soft" x="-30%" y="-10%" width="160%" height="120%">
          <feGaussianBlur stdDeviation="7" />
        </filter>
        <pattern
          id="st-windows"
          width={TOWER}
          height={FLOOR * 6}
          patternUnits="userSpaceOnUse"
        >
          <g className="st-mullion">
            {range(6).map((row) => (
              <rect key={row} y={row * FLOOR} width={TOWER} height="1.1" />
            ))}
            {range(5).map((column) => (
              <rect
                key={column}
                x={column * 9.75}
                width="3"
                height={FLOOR * 6}
              />
            ))}
          </g>
          <g className="st-unlit">
            {[2, 0, 3, 1].map((column, row) => (
              <rect
                key={row}
                x={column * 9.75 + 3}
                y={[0, 2, 3, 5][row]! * FLOOR}
                width="6.75"
                height={FLOOR}
              />
            ))}
          </g>
        </pattern>
        <clipPath id="st-above">
          <path d="M-20-320H80V0H-20Z" />
        </clipPath>
        <clipPath id="st-case-inside">
          <path d="M8 62H196V186H8Z" />
        </clipPath>
        <clipPath id="st-window">
          <rect x="-98" y="-150" width="196" height="116" rx="5" />
        </clipPath>

        {Object.entries(GLYPHS).map(([symbol, id]) => (
          <g key={id} id={id}>
            {symbolVectors[symbol]}
          </g>
        ))}

        <g id="st-world">
          <path fill="url(#st-sky)" d="M-220-120H700V240H-220Z" />
          {STARS.map((star) => (
            <circle
              key={`${star.x}:${star.y}`}
              className="st-star"
              cx={star.x}
              cy={star.y}
              r={star.r}
              opacity={star.opacity}
            />
          ))}
          <path className="st-ridge-0" d={ridge(166, 34, 0.4)} />
          <path className="st-ridge-1" d={ridge(182, 22, 2.6)} />
          <path className="st-ridge-2" d={ridge(196, 12, 4.4)} />
        </g>
        <g id="st-moonlight">
          <circle cx="448" cy="36" r="130" fill="url(#st-halo)" />
          <circle className="st-moon" cx="448" cy="36" r="15" />
          <g className="st-crater">
            <circle cx="443" cy="32" r="3.4" />
            <circle cx="452.5" cy="40" r="4.2" />
            <circle cx="444" cy="43.5" r="1.8" />
            <circle cx="453" cy="29" r="1.6" />
          </g>
        </g>
        <g id="st-floor">
          <path className="st-ground" d="M-220 200H700V270H-220Z" />
          <path className="st-kerb" d="M-220 200H700" />
        </g>
      </defs>
    </svg>
  );
});

function World({
  children,
  className,
  moon = true,
}: {
  children: ReactNode;
  className: string;
  moon?: boolean;
}) {
  return (
    <div className={`st-scene ${className}`}>
      <svg
        viewBox="0 0 472 236"
        preserveAspectRatio="xMidYMax meet"
        aria-hidden="true"
      >
        <use href="#st-world" />
        {moon && <use href="#st-moonlight" />}
        {children}
      </svg>
    </div>
  );
}

function Lock({ x, y }: { x: number; y: number }) {
  return (
    <g className="st-lock" transform={`translate(${x} ${y})`}>
      <path d="M-3.4-1V-4a3.4 3.4 0 0 1 6.8 0v3" />
      <rect x="-5.5" y="-1.4" width="11" height="8" rx="1.8" />
    </g>
  );
}

/** A white tag, like the win pill on Studio's reels. It grows on phones. */
function Tag({
  x,
  y,
  width,
  className,
  children,
}: {
  x: number;
  y: number;
  width: number;
  className: string;
  children: ReactNode;
}) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <g className="st-tag">
        <g className={className}>
          <rect
            className="st-tag-back"
            x={-width / 2}
            y="-10"
            width={width}
            height="20"
            rx="4"
          />
          {children}
        </g>
      </g>
    </g>
  );
}

function TagText({ children, x = 0 }: { children: ReactNode; x?: number }) {
  return (
    <text className="st-tag-text" x={x} y="4.4" textAnchor="middle">
      {children}
    </text>
  );
}

/** A figure in the open sky above the small machine. */
function Readout({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <g className="st-figure">{children}</g>
      <text className="st-label" x="14" y="44" dy=".7em">
        {label}
      </text>
    </>
  );
}

/** Steps through earlier values and rests on the last one. */
function Counter({
  values,
  times,
  x = 14,
  y = 36,
}: {
  values: readonly string[];
  /** When each value appears, in seconds. */
  times: readonly number[];
  x?: number;
  y?: number;
}) {
  return values.map((value, index) => (
    <text
      key={value}
      className={index === values.length - 1 ? "st-count last" : "st-count"}
      style={vars(span(times, index))}
      x={x}
      y={y}
    >
      {value}
    </text>
  ));
}

function Glyph({ symbol }: { symbol: string }) {
  return <g transform="translate(5 5) scale(.54)">{symbolUse(symbol)}</g>;
}

type CabinetMode = "still" | "spin";

function ReelCell({
  symbol,
  reel,
  row,
}: {
  symbol: string;
  reel: number;
  row: number;
}) {
  const won = row === 1 && reel < 3;
  return (
    <g transform={`translate(0 ${row * 40})`}>
      {["st-tile", ...(won ? ["st-won"] : [])].map((className) => (
        <rect
          key={className}
          className={className}
          x=".75"
          y=".75"
          width="34.5"
          height="34.5"
          rx="5"
        />
      ))}
      <g className={won || row > 2 ? undefined : "st-lost"}>
        <Glyph symbol={symbol} />
      </g>
    </g>
  );
}

// The machine stands on its own origin, so scaling keeps its feet down.
function Cabinet({ mode }: { mode: CabinetMode }) {
  return (
    <g className={mode === "spin" ? "st-spins" : undefined}>
      <ellipse rx="156" ry="11" fill="url(#st-shadow)" />
      <g transform="translate(122 -84)">
        <g className="st-lever">
          <path className="st-lever-arm" d="M4 0L15-46" />
          <circle className="st-lever-ball" cx="15.5" cy="-49" r="7.5" />
          <circle className="st-lever-glint" cx="13" cy="-51.5" r="2" />
        </g>
        <path
          className="st-lever-mount"
          d="M-4-13H7Q11-13 11-9V9Q11 13 7 13H-4Z"
        />
      </g>
      <path
        className="st-body"
        d="M-122 0V-154Q-122-166-110-168L-74-173Q0-208 74-173L110-168Q122-166 122-154V0Z"
      />
      <path
        className="st-body-edge"
        d="M-119-20V-153Q-119-163-109-165L-73-170Q0-204 73-170L109-165Q119-163 119-153V-20"
      />
      <g className="st-bulbs">
        {[-62, -46, -30, 30, 46, 62].map((x, index) => (
          <circle
            key={x}
            cx={x}
            cy={-164 - 17 * (1 - (x / 74) ** 2)}
            r="2.2"
            style={vars({ "--i": index })}
          />
        ))}
      </g>
      <circle className="st-crest-glow" cy="-174" r="30" fill="url(#st-glow)" />
      <g transform="translate(-12 -185) scale(.5)">{symbolUse("💎")}</g>
      <rect
        className="st-bezel"
        x="-106"
        y="-158"
        width="212"
        height="132"
        rx="10"
      />
      <g className="st-side-lights">
        <rect x="-115.5" y="-146" width="3" height="108" rx="1.5" />
        <rect x="112.5" y="-146" width="3" height="108" rx="1.5" />
      </g>
      <g clipPath="url(#st-window)">
        {REELS.map((column, reel) => (
          <g key={reel} transform={`translate(${-98 + reel * 40} -150)`}>
            <g className="st-strip" style={vars({ "--i": reel })}>
              {[...column, ...(mode === "spin" ? filler(reel) : [])].map(
                (symbol, row) => (
                  <ReelCell key={row} {...{ symbol, reel, row }} />
                ),
              )}
            </g>
          </g>
        ))}
      </g>
      <path className="st-deck" d="M-122-22H122L130 0H-130Z" />
      <path className="st-edge" d="M-122-22H122" />
      <ellipse className="st-button" cy="-11.5" rx="19" ry="5.5" />
      <g className="st-deck-keys">
        <rect x="-86" y="-14.5" width="26" height="6" rx="3" />
        <rect x="60" y="-14.5" width="26" height="6" rx="3" />
      </g>
    </g>
  );
}

function SmallCabinet() {
  return (
    <g transform="translate(62 214) scale(.45)">
      <Cabinet mode="still" />
    </g>
  );
}

// A tower is drawn full height and slides up through the ground, so its roof
// and floors never stretch.
function Tower({ tier, children }: { tier: number; children?: ReactNode }) {
  return (
    <g className={`st-tier-${tier}`}>
      <path className="st-side" d={`M${TOWER} 0l9-6v${TOWER_DEPTH}l-9 6Z`} />
      <path className="st-roof" d={`M0 0l9-6h${TOWER}l-9 6Z`} />
      <rect width={TOWER} height={TOWER_DEPTH} fill={`url(#st-face-${tier})`} />
      <rect width={TOWER} height={TOWER_DEPTH} fill="url(#st-windows)" />
      {children}
    </g>
  );
}

const plinth = `M-4 0L4-7H${TOWER + 14}L${TOWER + 6} 0Z`;

function Plots({ children }: { children: (tier: number) => ReactNode }) {
  return STORY_TIERS.map(({ label }, tier) => (
    <g key={label} transform={`translate(${plotX(tier)} ${GROUND})`}>
      <path className={`st-plinth st-tier-${tier}`} d={plinth} />
      <g clipPath="url(#st-above)">{children(tier)}</g>
    </g>
  ));
}

function PlotLabels() {
  return STORY_TIERS.map(({ label }, tier) => (
    <text
      key={label}
      className={tier === DIAMOND ? "st-label st-label-hero" : "st-label"}
      x={plotX(tier) + TOWER / 2 + 1}
      y={GROUND + 7}
      dy=".85em"
      textAnchor="middle"
    >
      {label}
    </text>
  ));
}

/** The Diamond on the roof of the tier the three Diamonds pay into. */
function Crest() {
  return (
    <g transform={`translate(${TOWER / 2 + 4} -17)`}>
      <circle r="24" fill="url(#st-glow)" />
      <g transform="translate(-11 -11) scale(.46)">{symbolUse("💎")}</g>
    </g>
  );
}

function PlannedCrest() {
  return (
    <g transform={`translate(${plotX(DIAMOND)} ${roofY(40)})`}>
      <Crest />
    </g>
  );
}

/* ---- 01 · Reels ---- */

const ReelsStory = memo(function ReelsStory() {
  return (
    <World className="st-reels">
      <g className="st-win-light">
        <path
          fill="url(#st-ray)"
          filter="url(#st-soft)"
          d="M206 70L70-130H190L228 40ZM266 70L402-130H282L244 40Z"
        />
        <circle cx="196" cy="130" r="190" fill="url(#st-glow)" />
      </g>
      <use href="#st-floor" />
      <g transform="translate(236 226)">
        <Cabinet mode="spin" />
      </g>
      <Tag x={196} y={104} width={40} className="st-win-tag">
        <TagText>10×</TagText>
      </Tag>
    </World>
  );
});

/* ---- 02 · Targets ---- */

// Eighteen floors leave 1–5× in blocks of three. Fifteen land on 5–20× and
// three on <1×, which holds both the hit rate and RTP.
const BLOCK_FLOORS = 3;
const blocks = range(6).map((index) => {
  const target = index < 5 ? DIAMOND : LOW;
  const from = roofY(34 - index * BLOCK_FLOORS);
  const to = roofY(target === DIAMOND ? 25 + (index + 1) * BLOCK_FLOORS : 9);
  const x0 = plotX(MIDDLE);
  const x1 = plotX(target);
  return {
    target,
    path: `path("M${x0} ${from}Q${(x0 + x1) / 2} ${Math.min(from, to) - 46} ${x1} ${to}")`,
  };
});

function PlannedTower({ tier }: { tier: number }) {
  const { before = 0, plan = 0, locked } = STORY_TIERS[tier] ?? {};
  if (!plan) return null;
  const middle = TOWER / 2;
  const steps = Math.abs(plan - before) / BLOCK_FLOORS;
  return (
    <g className="st-rise" style={vars({ "--h": before, "--i": tier })}>
      <g
        className={`st-shift st-shift-${tier}`}
        style={vars({ "--h": plan - before })}
      >
        <Tower tier={tier}>
          <rect className="st-sign" width={TOWER} height="20.4" />
          <g className="st-points">
            {range(steps + 1).map((moved) => (
              <text
                key={moved}
                className={moved === steps ? "last" : undefined}
                style={vars({ "--i": moved })}
                x={middle}
                y="10"
                dy=".36em"
              >
                {before + Math.sign(plan - before) * moved * BLOCK_FLOORS}
              </text>
            ))}
          </g>
        </Tower>
        {locked && <Lock x={middle + 4} y={-15} />}
      </g>
    </g>
  );
}

const TargetsStory = memo(function TargetsStory() {
  return (
    <World className="st-targets">
      <use href="#st-floor" />
      <Plots>{(tier) => <PlannedTower tier={tier} />}</Plots>
      <Lock x={plotX(0) + TOWER / 2 + 5} y={GROUND - 16} />
      {/* The planned height goes up first, then the floors arrive. */}
      <g transform={`translate(${plotX(DIAMOND)} ${GROUND})`}>
        <g clipPath="url(#st-above)">
          <g className="st-drag" style={vars({ "--h": 40 })}>
            <path
              className="st-planned"
              d={`M0 ${TOWER_DEPTH}V0H${TOWER}V${TOWER_DEPTH}`}
            />
            <Crest />
            <path
              className="st-cursor"
              transform={`translate(${TOWER / 2 + 7} -13)`}
              d="M0 0V15.4L4.1 11.7L6.8 17.6L9.6 16.3L7 10.6H12.4Z"
            />
          </g>
        </g>
      </g>
      {blocks.map(({ target, path }, index) => (
        <g
          key={index}
          className="st-block"
          style={{ ...vars({ "--i": index }), offsetPath: path }}
        >
          <rect
            className={`st-tier-${MIDDLE}`}
            width={TOWER}
            height={BLOCK_FLOORS * FLOOR}
          />
          <rect
            className={`st-block-new st-tier-${target}`}
            width={TOWER}
            height={BLOCK_FLOORS * FLOOR}
          />
          <rect
            width={TOWER}
            height={BLOCK_FLOORS * FLOOR}
            fill="url(#st-windows)"
          />
        </g>
      ))}
      <SmallCabinet />
      <PlotLabels />
      <Readout label="5–20× chance">
        <text className="st-was" x="14" y="36">
          2.5%
        </text>
        <text className="st-now st-changed" x="14" y="36">
          4.0%
        </text>
      </Readout>
    </World>
  );
});

/* ---- 03 · Optimize ---- */

// The genetic algorithm. Each candidate is a small skyline on the ground and a
// strand of genes, its reel stops, in the sky. Every generation picks two
// parents, crosses their genes into a child and mutates one. The Diamond stop
// is locked, so it is the same in every candidate.
const GENE_TIMES = [1.1, 2.2, 2.85, 3.35] as const;
const GENE_END = 3.85;
/** A generation is over once its child is complete. */
const GENERATION_TIMES = [0, 2, 2.7, 3.2, 3.7] as const;
const LOCKED_GENE = 3;

interface Generation {
  readonly name: string;
  /** RTP of the elite minus the 96% target, before rounding to floors. */
  readonly delta: string;
  /** RTP points by tier for the elite. It never gets worse. */
  readonly elite: readonly number[];
  /** How far the rest of the population still is from the plan. */
  readonly spread: number;
}
export const STORY_GENERATIONS: readonly Generation[] = [
  { name: "1", delta: "6.20%", elite: [0, 26, 33, 12, 19], spread: 1 },
  { name: "4", delta: "2.71%", elite: [0, 5, 28, 23, 37], spread: 0.6 },
  { name: "9", delta: "0.96%", elite: [0, 14, 20, 32, 31], spread: 0.32 },
  { name: "16", delta: "0.31%", elite: [0, 7, 18, 41, 30], spread: 0.16 },
  { name: "32", delta: "0.04%", elite: [0, 9, 16, 40, 31], spread: 0.06 },
];

// Which parent each gene comes from, for the child of each generation.
const CROSSES = [
  { a: "🔔🍋⭐💎🍒🔔🍋", b: "🍒⭐🍋💎⭐🍒🔔", from: "ABAABMA", mutant: "🍋" },
  { a: "🍒⭐🍒💎🍋⭐🔔", b: "⭐🔔⭐💎🍒🍋🍒", from: "BMBAAAB", mutant: "🍋" },
  { a: "🍋🔔🍒💎⭐🍒⭐", b: "🔔🍒🍋💎🔔⭐🍋", from: "AABAMBA", mutant: "🍒" },
  { a: "🍒🍋🔔💎⭐🍋🔔", b: "⭐🔔⭐💎🍒🔔🍋", from: "ABBAAMB", mutant: "7️⃣" },
].map(({ a, b, from, mutant }) => ({ a: [...a], b: [...b], from, mutant }));

const STRAND_A = { x: 86, y: 35, pitch: 21 };
const STRAND_B = { x: 386, y: 35, pitch: 21 };
const STRAND_CHILD = { x: 236, y: 84, pitch: 29 };
type Strand = typeof STRAND_A;
const geneX = ({ x, pitch }: Strand, gene: number) =>
  x + (gene - LOCKED_GENE) * pitch;

/** One backbone. It runs past the strand's ends so that it can wind. */
function backbone({ pitch }: Strand, side: 1 | -1) {
  const start = -11.5 * pitch;
  const reach = side * pitch * 0.82;
  return range(23).reduce(
    (path, wave) =>
      `${path}q${pitch / 2} ${wave % 2 ? -reach * 1.2 : reach * 1.2} ${pitch} 0`,
    `M${start} 0`,
  );
}

function Helix({ strand, sides }: { strand: Strand; sides: [string, string] }) {
  const { x, y, pitch } = strand;
  const clip = `st-helix-${x}`;
  return (
    <g transform={`translate(${x} ${y})`}>
      <clipPath id={clip}>
        <rect x={-3.5 * pitch} y="-30" width={7 * pitch} height="60" />
      </clipPath>
      <g className="st-rungs">
        {range(7).map((gene) => {
          const gap = (gene - LOCKED_GENE) * pitch;
          return <path key={gene} d={`M${gap} ${-pitch / 2}V${pitch / 2}`} />;
        })}
      </g>
      <g clipPath={`url(#${clip})`}>
        <g className="st-wind" style={vars({ "--turn": `${pitch * 8}px` })}>
          <path className={`st-bone st-${sides[1]}`} d={backbone(strand, -1)} />
          <path className={`st-bone st-${sides[0]}`} d={backbone(strand, 1)} />
        </g>
      </g>
    </g>
  );
}

function Bead({ symbol, origin }: { symbol: string; origin: string }) {
  return (
    <g className={`st-bead st-from-${origin}`}>
      <circle r="11" />
      <g transform="translate(-8 -8) scale(.333)">{symbolUse(symbol)}</g>
    </g>
  );
}

const ORIGINS: Readonly<Record<string, string>> = {
  A: "a",
  B: "b",
  M: "mutated",
};

const crossing = (turn: number) => span(GENE_TIMES, turn, GENE_END);
/** The first parents are in place before they are chosen. */
const parenting = (turn: number) =>
  span([0, ...GENE_TIMES.slice(1)], turn, GENE_END);
const layer = (name: string, turn: number) =>
  turn === CROSSES.length - 1 ? `${name} last` : name;

function LockedGene() {
  return (
    <>
      <Bead symbol="💎" origin="locked" />
      <g className="st-gene-lock" transform="translate(9.5 9.5)">
        <circle r="7.4" />
        <g transform="scale(.72)">
          <Lock x={0} y={-0.8} />
        </g>
      </g>
    </>
  );
}

function ParentGenes({ strand, side }: { strand: Strand; side: "a" | "b" }) {
  return range(7).map((gene) => (
    <g
      key={gene}
      transform={`translate(${geneX(strand, gene)} ${strand.y}) scale(.76)`}
    >
      {gene === LOCKED_GENE ? (
        <LockedGene />
      ) : (
        CROSSES.map((cross, turn) => (
          <g
            key={turn}
            className={layer("st-parent-gene", turn)}
            style={vars(parenting(turn))}
          >
            <Bead symbol={cross[side][gene] ?? ""} origin={side} />
          </g>
        ))
      )}
    </g>
  ));
}

function ChildGenes() {
  return range(7).map((gene) => (
    <g
      key={gene}
      transform={`translate(${geneX(STRAND_CHILD, gene)} ${STRAND_CHILD.y})`}
    >
      {gene === LOCKED_GENE ? (
        <LockedGene />
      ) : (
        CROSSES.map(({ a, b, from, mutant }, turn) => {
          const pick = from[gene] ?? "A";
          const parent = pick === "B" ? STRAND_B : STRAND_A;
          const symbol = pick === "M" ? mutant : (pick === "B" ? b : a)[gene];
          return (
            <g
              key={turn}
              className={layer(
                pick === "M" ? "st-mutant" : "st-inherited",
                turn,
              )}
              style={vars({
                ...crossing(turn),
                "--dx": `${geneX(parent, gene) - geneX(STRAND_CHILD, gene)}px`,
                "--dy": `${parent.y - STRAND_CHILD.y}px`,
              })}
            >
              <Bead symbol={symbol ?? ""} origin={ORIGINS[pick] ?? "a"} />
            </g>
          );
        })
      )}
    </g>
  ));
}

const CITY_FLOOR = 1.55;
const CITY_PITCH = 16;
const cityX = (tier: number) => (tier - 1) * CITY_PITCH - 32;
const CITY_PLAN = STORY_TIERS.slice(1)
  .map(({ plan }, index) => `M${cityX(index + 1)} 0V${-plan * CITY_FLOOR}h13V0`)
  .join("");

/**
 * One candidate's payout mix. Each tower slides to its next height, and the
 * ground in front hides the rest of it.
 */
function Candidate({
  heights,
  flat,
}: {
  /** RTP points by generation, then by tier. */
  heights: readonly (readonly number[])[];
  flat?: boolean;
}) {
  return [1, 2, 3, 4].map((tier) => (
    <g key={tier} transform={`translate(${cityX(tier)} 0)`}>
      <g
        className={`st-breed st-tier-${tier}`}
        style={vars(
          Object.fromEntries(
            heights.map((floors, generation) => [
              `--g${generation}`,
              `${(-(floors[tier] ?? 0) * CITY_FLOOR).toFixed(1)}px`,
            ]),
          ),
        )}
      >
        {!flat && <path className="st-side" d="M13 0l3-2V72H13Z" />}
        {!flat && <path className="st-roof" d="M0 0l3-2H16l-3 2Z" />}
        <rect width="13" height="72" fill={`url(#st-face-${tier})`} />
      </g>
    </g>
  ));
}

// First-generation distance from the plan by tier. It shrinks as they breed.
const MISSES = [
  [18, 14, -29, -13],
  [-7, 25, -22, 12],
  [22, -10, -12, -22],
  [-6, 20, -34, 16],
  [12, -13, -20, 11],
  [26, 8, -30, -8],
] as const;
const population = MISSES.map((misses, candidate) =>
  STORY_GENERATIONS.map(({ spread }, generation) => [
    0,
    ...misses.map((miss, index) => {
      const flip = (candidate + index + generation) % 3 === 0 ? -0.5 : 1;
      const plan = STORY_TIERS[index + 1]?.plan ?? 0;
      return Math.max(
        2,
        plan + Math.round(miss * spread * (generation ? flip : 1)),
      );
    }),
  ]),
);
const candidate = (index: number) => population[index % population.length]!;
const ELITE = STORY_GENERATIONS.map(({ elite }) => elite);
const FAR = range(13).map((index) => -196 + index * 72);
const REST = [-64, 11, 161, 311, 461, 536];

const OptimizeStory = memo(function OptimizeStory() {
  return (
    <World className="st-optimize" moon={false}>
      <circle
        className="st-dawn"
        cx="236"
        cy="150"
        r="150"
        fill="url(#st-halo)"
      />
      <g className="st-far">
        {FAR.map((x, index) => (
          <g key={x} transform={`translate(${x} 190) scale(.62)`}>
            <Candidate heights={candidate(index)} flat />
          </g>
        ))}
      </g>
      <g className="st-rest">
        {REST.map((x, index) => (
          <g key={x} transform={`translate(${x} ${GROUND}) scale(.84)`}>
            <Candidate heights={candidate(index + 2)} />
            <path className="st-planned" d={CITY_PLAN} />
          </g>
        ))}
      </g>
      {[STRAND_A, STRAND_B].map(({ x }, index) => (
        <g key={x} transform={`translate(${x} ${GROUND})`}>
          <g className={`st-chosen st-${index ? "b" : "a"}`}>
            <path className="st-beam" d="M-74-150H74L44 0H-44Z" />
          </g>
          <Candidate heights={candidate(index)} />
          <path className="st-planned" d={CITY_PLAN} />
        </g>
      ))}
      {/* Each finished child becomes the next candidate. */}
      <path className="st-born" d="M134 102H338L282 200H190Z" />
      <g transform={`translate(236 ${GROUND}) scale(1.2)`}>
        <Candidate heights={ELITE} />
        <path className="st-planned" d={CITY_PLAN} />
        <g className="st-fits">
          <g transform="translate(7.5 -70)">
            <circle r="24" fill="url(#st-glow)" />
            <g transform="translate(-7 -7) scale(.29)">{symbolUse("💎")}</g>
          </g>
        </g>
      </g>

      <use href="#st-floor" />
      <g className="st-operators">
        <text
          className="st-label st-a st-crossed"
          x="122"
          y="82"
          textAnchor="end"
        >
          Crossover
        </text>
        <text className="st-label st-mutated" x="350" y="82">
          Mutated
        </text>
      </g>
      <g className="st-chosen">
        {[STRAND_A, STRAND_B].map(({ x }, index) => (
          <text
            key={x}
            className={`st-label st-${index ? "b" : "a"}`}
            x={x}
            y={GROUND + 7}
            dy=".85em"
            textAnchor="middle"
          >
            Parent {index ? "B" : "A"}
          </text>
        ))}
        <Helix strand={STRAND_A} sides={["a", "a"]} />
        <Helix strand={STRAND_B} sides={["b", "b"]} />
        <ParentGenes strand={STRAND_A} side="a" />
        <ParentGenes strand={STRAND_B} side="b" />
      </g>
      <Helix strand={STRAND_CHILD} sides={["a", "b"]} />
      <ChildGenes />

      <text
        className="st-label st-label-hero"
        x="236"
        y={GROUND + 7}
        dy=".85em"
        textAnchor="middle"
      >
        Elite
      </text>
      <g className="st-figure" textAnchor="middle">
        <Counter
          x={236}
          y={30}
          times={GENERATION_TIMES}
          values={STORY_GENERATIONS.map(({ name }) => `Gen ${name}`)}
        />
      </g>
      <g className="st-label" textAnchor="middle">
        <Counter
          x={236}
          y={48}
          times={GENERATION_TIMES}
          values={STORY_GENERATIONS.map(({ delta }) => `Δ ${delta}`)}
        />
      </g>
    </World>
  );
});

/* ---- 04 · Generate ---- */

const LAUNCH = { x: 60, y: 122 };
function flight(tier: number) {
  const x = plotX(tier) + TOWER / 2 + 3;
  const y = roofY(STORY_TIERS[tier]?.plan ?? 0) - (tier === DIAMOND ? 17 : 4);
  const top = Math.min(y, LAUNCH.y) - 56;
  return `M${LAUNCH.x} ${LAUNCH.y}Q${(LAUNCH.x + x) / 2} ${top} ${x} ${y}`;
}
const SEED_TIERS = [0, 1, 0, 2, 3, 0, 1, 4, 0, 2, 1, 3] as const;
const seeds = range(36).map((index) => ({
  tier: SEED_TIERS[index % SEED_TIERS.length] ?? 0,
  delay: `${(0.35 + index * 0.068).toFixed(2)}s`,
}));

function Vessel({ tier }: { tier: number }) {
  const plan = STORY_TIERS[tier]?.plan ?? 0;
  if (!plan) return <path className="st-landed" d={plinth} />;
  const height = plan * FLOOR;
  return (
    <g transform={`translate(0 ${-height})`}>
      <Tower tier={tier} />
      {/* Dark glass draws back a floor at a time as seeds land. */}
      <g className="st-empty" style={vars({ "--floors": plan, "--i": tier })}>
        <path className="st-empty-side" d={`M${TOWER} 0l9-6v${height}l-9 6Z`} />
        <rect className="st-empty-face" width={TOWER} height={height} />
        <rect
          className="st-empty-grid"
          width={TOWER}
          height={height}
          fill="url(#st-windows)"
        />
      </g>
      <path
        className={`st-vessel st-tier-${tier}`}
        d={`M0 ${height}V0H${TOWER}V${height}M0 0l9-6h${TOWER}l-9 6M${TOWER + 9}-6V${height - 6}`}
      />
    </g>
  );
}

const GenerateStory = memo(function GenerateStory() {
  return (
    <World className="st-generate">
      <use href="#st-floor" />
      <Plots>{(tier) => <Vessel tier={tier} />}</Plots>
      <g className="st-flights">
        {STORY_TIERS.map(({ label }, tier) => (
          <path
            key={label}
            className={tier === DIAMOND ? "hero" : undefined}
            d={flight(tier)}
          />
        ))}
      </g>
      {seeds.map(({ tier, delay }, index) => (
        <circle
          key={index}
          className={`st-seed st-tier-${tier}`}
          r="2.6"
          style={{
            ...vars({ "--at": delay }),
            offsetPath: `path("${flight(tier)}")`,
          }}
        />
      ))}
      <g className="st-crest-lit">
        <PlannedCrest />
      </g>
      <g
        className="st-hero-seed"
        style={{ offsetPath: `path("${flight(DIAMOND)}")` }}
      >
        <circle r="16" fill="url(#st-glow)" />
        <g transform="translate(-9 -9) scale(.38)">{symbolUse("💎")}</g>
      </g>
      <SmallCabinet />
      <Tag x={262} y={26} width={98} className="st-seed-tag">
        <TagText>{SEED} · 10×</TagText>
      </Tag>
      <PlotLabels />
      <Readout label="Seeds kept">
        <Counter
          times={[0, 1.35, 2.1, 2.85]}
          values={["2,148", "4,930", "7,611", "10,000"]}
        />
      </Readout>
    </World>
  );
});

/* ---- 05 · Export ---- */

const CHECKS = [
  { label: "Mix", x: 10 },
  { label: "RTP", x: 66 },
  { label: "Replay", x: 126 },
] as const;

const ExportStory = memo(function ExportStory() {
  return (
    <World className="st-export">
      <use href="#st-floor" />
      <g transform="translate(16 0)">
        <ellipse cx="102" cy="222" rx="126" ry="10" fill="url(#st-shadow)" />
        <path className="st-case-back" d="M8 62H196V186H8Z" />
        <g transform="translate(-81 74) scale(.56)">
          <Plots>
            {(tier) => {
              const { plan = 0 } = STORY_TIERS[tier] ?? {};
              return plan ? (
                <g transform={`translate(0 ${-plan * FLOOR})`}>
                  <Tower tier={tier} />
                </g>
              ) : null;
            }}
          </Plots>
          <PlannedCrest />
        </g>
        <g clipPath="url(#st-case-inside)">
          <g className="st-scan">
            <path className="st-scan-trail" d="M-40 62H0V186H-40Z" />
            <path className="st-scan-line" d="M0 62V186" />
          </g>
        </g>
        <g className="st-case">
          <path className="st-glass" d="M8 62H196V186H8Z" />
          <path className="st-glint" d="M20 62H52L24 186H8V116Z" />
          <path className="st-lid" d="M2 52H202V63H2Z" />
        </g>
        <path className="st-deck" d="M0 186H204L210 220H-6Z" />
        <path className="st-edge" d="M0 186H204" />
        {CHECKS.map(({ label, x }, index) => (
          <g
            key={label}
            transform={`translate(${x} 203)`}
            style={vars({ "--i": index })}
          >
            <g className="st-check">
              <circle r="7" />
              <path d="M-3.2.2L-.8 2.6L3.4-2.4" pathLength="1" />
            </g>
            <text className="st-label" x="11" dy=".36em">
              {label}
            </text>
          </g>
        ))}
        <text className="st-label st-file" x="102" y="40" textAnchor="middle">
          emotiona-rounds.tar
        </text>
      </g>
      <g transform="translate(348 222) scale(.82)">
        <circle
          className="st-win-light"
          cx="-40"
          cy="-92"
          r="150"
          fill="url(#st-glow)"
        />
        <Cabinet mode="spin" />
      </g>
      <path className="st-handoff" d="M214 48Q256 12 330 34" />
      <Tag x={348} y={36} width={58} className="st-sent-seed">
        <TagText>{SEED}</TagText>
      </Tag>
      <Tag x={315} y={121} width={40} className="st-win-tag">
        <TagText>10×</TagText>
      </Tag>
    </World>
  );
});

export const SIGN_IN_STORY_SCENES: SignInCarouselScenes = {
  art: <StoryArt />,
  slides: [
    {
      index: 0,
      number: "01",
      tabLabel: "Reels",
      eyebrow: "01 · Reels",
      chip: "3× Diamond · 10×",
      title: "Start with a win",
      description: "Three Diamonds on the middle line pay 10× the wager.",
    },
    {
      index: 1,
      number: "02",
      tabLabel: "Targets",
      eyebrow: "02 · Targets",
      chip: "96.00% RTP",
      title: "Plan how often it pays",
      description:
        "Each floor is a point of RTP. Raise a tier, the rest rebalance.",
    },
    {
      index: 2,
      number: "03",
      tabLabel: "Optimize",
      eyebrow: "03 · Optimize",
      chip: "Gen 32 · Δ 0.04%",
      title: "Breed reels that fit the plan",
      description:
        "The fittest reels cross and mutate. The Diamond win stays locked.",
    },
    {
      index: 3,
      number: "04",
      tabLabel: "Generate",
      eyebrow: "04 · Generate",
      chip: "Every tier filled",
      title: "Fill it with real rounds",
      description: "Each seed plays the game and lands in the tier it pays.",
    },
    {
      index: 4,
      number: "05",
      tabLabel: "Export",
      eyebrow: "05 · Export",
      chip: "Verified",
      title: "Ship it and replay it exactly",
      description: `Seed ${SEED} lands the same three Diamonds in your client.`,
    },
  ],
  scenes: [ReelsStory, TargetsStory, OptimizeStory, GenerateStory, ExportStory],
};
