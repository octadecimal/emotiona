import { useId } from "react";

type SkylineArtProps = {
  variant: "c2" | "skyline" | "particles";
  layout: "compact" | "tall";
};

const width = 1080;
const height = 128;
// The uninterrupted lines need space below the compact crop for the third layer.
const continuousHeight = 160;
const backdrop = "#131e2a";
const layers = [
  { end: 619, fill: "#385b68", stroke: "#a0cbbe" },
  { end: 592, fill: "#244150", stroke: "#6ba5ad" },
  { end: 565, fill: "#172d3d", stroke: "#467786" },
];
const colors = ["#8bbfc4", "#75b8b2", "#9ebfd3", "#83d4c4"];
const compactFade = [
  [0, 1],
  [0.22, 0.94],
  [0.4, 0],
  [0.56, 0],
  [0.71, 1],
] as const;
const tallFade = [
  [0, 1],
  [0.28, 0.94],
  [0.46, 0],
  [0.56, 0],
  [0.71, 1],
] as const;
const edgeFade = [
  [0, 1],
  [0.14, 0],
  [0.86, 0],
  [1, 1],
] as const;
const glyphs = [
  {
    name: "seven",
    shape: <path d="M-7 -8H8V-5Q2 1 2 8H-4Q-3 2 4 -4H-4L-5 -2H-8Z" />,
  },
  {
    name: "star",
    shape: <path d="M0 -9 2.6 -3 9 -3 4 1 5.6 8 0 4 -5.6 8 -9 -3 -2.6 -3Z" />,
  },
  {
    name: "cherries",
    shape: (
      <>
        <circle cx="-4.6" cy="4" r="4.1" />
        <circle cx="4.6" cy="4" r="4.1" />
        <path
          d="M-5 4Q1 0 2 -7L5 4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        />
        <path d="M2 -6Q-5 -10 -7 -6H2" />
      </>
    ),
  },
  { name: "diamond", shape: <path d="M0 -9 7 0 0 9 -7 0Z" /> },
  {
    name: "flower",
    shape: Array.from({ length: 10 }, (_, index) => (
      <ellipse
        key={index}
        cy="-5.4"
        rx="1.85"
        ry="3.6"
        transform={`rotate(${index * 36})`}
      />
    )),
  },
  {
    name: "heart",
    shape: <path d="M0 8Q-14 -3 -6 -7Q-2 -9 0 -5Q4 -11 8 -5Q11 -1 0 8" />,
  },
];

function elevation(x: number, layer: number) {
  const distance = Math.abs(x - 484);
  return Math.round(
    100 +
      layer * 16 -
      (48 - layer * 8) *
        Math.exp(-(((distance - 129 + layer * 26) / 67) ** 2)) -
      7 * Math.cos(x * 0.059 + layer) -
      3 * Math.sin(x * 0.19 + layer),
  );
}

function steps(start: number, end: number, layer: number) {
  let path = "";
  for (let x = start; x <= end; x += 9) {
    path += `H${x}V${elevation(x, layer)}`;
  }
  return path;
}

const contours = layers.map((layer, index) => {
  const dissolve = `M160 132${steps(160, layer.end, index)}`;
  const continuous = `M0 ${elevation(0, index)}${steps(160 % 9, width, index)}H${width}`;
  return {
    ...layer,
    dissolveStroke: `${dissolve}h7`,
    dissolveFill: `${dissolve}h36v150H160Z`,
    continuousStroke: continuous,
    continuousFill: `${continuous}V${continuousHeight}H0Z`,
  };
});

type Point = {
  x: number;
  y: number;
  size: number;
  opacity: number;
  angle: number;
  glyph: string;
  color: string;
};

function dissolvePoints() {
  const points: Point[] = [];
  let seed = 731;
  function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }

  function accept(x: number, y: number, size: number, opacity: number) {
    if (
      points.some(
        (point) =>
          Math.hypot(x - point.x, y - point.y) < (size + point.size) * 0.55,
      )
    ) {
      return;
    }

    // Rejected positions never draw a rotation, glyph or color.
    const angle = (random() - 0.5) * 106;
    const glyph = glyphs[Math.floor(random() * glyphs.length)]!.name;
    const color = colors[Math.floor(random() * colors.length)]!;
    points.push({ x, y, size, opacity, angle, glyph, color });
  }

  layers.forEach(({ end }, layer) => {
    for (let step = 0; step < 29; step++) {
      const x = end - 158 + step * 9 + random() * 3;
      const spread = Math.min(1, step / 16);
      const y = elevation(x, layer) + (random() - 0.5) * (3 + spread ** 2 * 44);
      accept(
        x,
        y,
        3.6 + random() * 3.6,
        (0.105 + random() * 0.13) * Math.min(1, (step + 1) / 11),
      );

      if (step > 4) {
        for (let scatter = 0; scatter < 2; scatter++) {
          accept(
            x + random() * 9,
            y + (random() - 0.58) * (12 + 84 * spread),
            2.3 + random() * 3.4,
            (0.06 + random() * 0.11) * spread,
          );
        }
      }
    }
  });

  return points;
}

const points = dissolvePoints();

function percent(length: number, total: number) {
  return `${(length / total) * 100}%`;
}

export function SkylineArt({ variant, layout }: SkylineArtProps) {
  const id = useId();
  const continuous = variant === "skyline";
  const sceneHeight = continuous ? continuousHeight : height;
  const fade = continuous
    ? edgeFade
    : layout === "tall"
      ? tallFade
      : compactFade;

  return (
    <svg
      className="skyline-art"
      aria-hidden="true"
      focusable="false"
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        overflow: "hidden",
        pointerEvents: "none",
        backgroundColor: backdrop,
      }}
    >
      <defs>
        <linearGradient id={`${id}-sky`} x2="0" y2="1">
          <stop stopColor="#122132" />
          <stop offset=".67" stopColor="#416876" />
          <stop offset="1" stopColor="#172d39" />
        </linearGradient>
        <radialGradient id={`${id}-halo`}>
          <stop stopColor="#ffda97" stopOpacity=".045" />
          <stop offset="1" stopColor="#7acbbb" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}-fade`}>
          {fade.map(([offset, opacity]) => (
            <stop
              key={offset}
              offset={offset}
              stopColor={backdrop}
              stopOpacity={opacity}
            />
          ))}
        </linearGradient>
        {!continuous &&
          contours.map(({ end, fill, stroke }) => (
            <g key={end}>
              <linearGradient
                id={`${id}-fill-${end}`}
                gradientUnits="userSpaceOnUse"
                x1={end - 170}
                x2={end + 34}
              >
                <stop stopColor={fill} />
                <stop offset="1" stopColor={fill} stopOpacity="0" />
              </linearGradient>
              <linearGradient
                id={`${id}-stroke-${end}`}
                gradientUnits="userSpaceOnUse"
                x1={end - 164}
                x2={end}
              >
                <stop stopColor={stroke} />
                <stop offset="1" stopColor={stroke} stopOpacity="0" />
              </linearGradient>
            </g>
          ))}
        {variant === "c2" &&
          glyphs.map(({ name, shape }) => (
            <g key={name} id={`${id}-${name}`}>
              {shape}
            </g>
          ))}
      </defs>
      <svg
        width="100%"
        height="100%"
        viewBox={`0 0 ${width} ${sceneHeight}`}
        preserveAspectRatio="none"
      >
        <g opacity=".34">
          <rect width={width} height={sceneHeight} fill={`url(#${id}-sky)`} />
          <ellipse
            cx="484"
            cy="65"
            rx="218"
            ry="117"
            fill={`url(#${id}-halo)`}
          />
          {contours.map((contour) => (
            <g key={contour.end}>
              <path
                d={
                  continuous ? contour.continuousStroke : contour.dissolveStroke
                }
                fill="none"
                stroke={
                  continuous
                    ? contour.stroke
                    : `url(#${id}-stroke-${contour.end})`
                }
                strokeWidth=".9"
              />
              <path
                d={continuous ? contour.continuousFill : contour.dissolveFill}
                fill={
                  continuous ? contour.fill : `url(#${id}-fill-${contour.end})`
                }
                opacity=".88"
              />
            </g>
          ))}
        </g>
      </svg>
      {!continuous &&
        points.map(({ x, y, size, opacity, angle, glyph, color }) => (
          // Scale each glyph uniformly around its center while its position
          // follows the same percentage coordinates as the stretched steps.
          <svg
            key={x}
            x={percent(x, width)}
            y={percent(y, height)}
            width={percent(size, width)}
            height={percent(size, height)}
            viewBox="0 0 18 18"
            preserveAspectRatio="xMinYMin meet"
            overflow="visible"
            fill={color}
            color={color}
            opacity={opacity}
          >
            {variant === "particles" ? (
              <circle r="4" />
            ) : (
              <use href={`#${id}-${glyph}`} transform={`rotate(${angle})`} />
            )}
          </svg>
        ))}
      <rect width="100%" height="100%" fill={`url(#${id}-fade)`} />
    </svg>
  );
}
