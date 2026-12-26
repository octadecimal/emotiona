import type { ComponentPropsWithRef } from "react";

const paths = {
  chevR: "M6 3.5 10.5 8 6 12.5",
  chevD: "M3.5 6 8 10.5 12.5 6",
  module: "M8 1.8 13.5 5v6L8 14.2 2.5 11V5z M2.5 5 8 8.2 13.5 5 M8 8.2v6",
  group: "M2.5 2.5h11v11h-11z M5 5h2.5v2.5H5z M8.5 8.5H11V11H8.5z",
  lock: "M4.5 7.5h7v5.5h-7z M6 7.5V5.5a2 2 0 0 1 4 0v2",
  orch: "M3 3.5h4v3H3z M9 9.5h4v3H9z M5 6.5v3a1.5 1.5 0 0 0 1.5 1.5H9",
  scene: "M8 2 14 5 8 8 2 5z M2 8l6 3 6-3 M2 11l6 3 6-3",
  "el-artwork": "M2.5 3.5h11v9h-11z M2.5 10.5 6 7.5l3 2.5 2-1.5 2.5 2",
  "el-text": "M4 4h8 M8 4v8.5 M6.5 12.5h3",
  "el-group": "M2.5 4.5h4l1.2 1.5h5.8v6.5h-11z",
  "el-reels": "M2.5 3h11v10h-11z M6.2 3v10 M9.8 3v10 M2.5 6.3h11 M2.5 9.7h11",
  "el-glow":
    "M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z M8 1.8v1.7 M8 12.5v1.7 M1.8 8h1.7 M12.5 8h1.7",
  "el-frame": "M2.5 2.5h11v11h-11z M5 5h6v6H5z",
  "el-prop": "M8 2.5 13 12.5H3z",
  "el-background":
    "M2.5 3.5h11v9h-11z M2.5 9c2-1.5 3.5-1.5 5.5 0s3.5 1.5 5.5 0",
  sound:
    "M6 11.5V3.5l6-1.2v8 M6 11.5a1.8 1.5 0 1 1-3.6 0 1.8 1.5 0 0 1 3.6 0z M12 10.3a1.8 1.5 0 1 1-3.6 0 1.8 1.5 0 0 1 3.6 0z",
  system: "M3 4.5h10 M3 8h10 M3 11.5h10 M6 3v3 M10.5 6.5v3 M5 10v3",
  link: "M6.5 9.5 9.5 6.5 M7 4.5l1-1a2.5 2.5 0 0 1 3.5 3.5l-1 1 M9 11.5l-1 1A2.5 2.5 0 0 1 4.5 9l1-1",
  eye: "M1.8 8S4 3.8 8 3.8 14.2 8 14.2 8 12 12.2 8 12.2 1.8 8 1.8 8z M8 6.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6z",
  plus: "M8 3.5v9 M3.5 8h9",
  play: "M5 3.5v9l7.5-4.5z",
  pause: "M5 3.5v9 M11 3.5v9",
  prev: "M11 3.5 6 8l5 4.5z M4.5 3.5v9",
  next: "M5 3.5 10 8l-5 4.5z M11.5 3.5v9",
  warn: "M8 2.5 14 13H2z M8 6.5v3.2 M8 11.3v.2",
  error:
    "M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2z M5.8 5.8l4.4 4.4 M10.2 5.8l-4.4 4.4",
  check: "M3.5 8.5 6.5 11.5 12.5 4.5",
  dash: "M4 8h8",
  target:
    "M8 1.5v3 M8 11.5v3 M1.5 8h3 M11.5 8h3 M8 4.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z",
  reset: "M4 6.5h5.5a3 3 0 0 1 0 6H6 M4 6.5 6.5 4 M4 6.5 6.5 9",
  max: "M3 6V3h3 M13 10v3h-3 M3 3l4 4 M13 13 9 9",
  close: "M4 4l8 8 M12 4l-8 8",
  grip: "M6 4v.01 M10 4v.01 M6 8v.01 M10 8v.01 M6 12v.01 M10 12v.01",
  ext: "M9 3h4v4 M13 3 7.5 8.5 M11 9.5V13H3V5h3.5",
  search: "M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z M10.5 10.5 13.5 13.5",
  timer: "M8 4a5 5 0 1 0 0 10A5 5 0 0 0 8 4z M8 6.5V9l1.8 1 M6.5 1.8h3",
  bolt: "M9 1.8 4 9h3.5L7 14.2 12 7H8.5z",
  wave: "M8 8v.01 M5.2 10.8a4 4 0 0 1 0-5.6 M10.8 5.2a4 4 0 0 1 0 5.6 M3.2 12.8a6.8 6.8 0 0 1 0-9.6 M12.8 3.2a6.8 6.8 0 0 1 0 9.6",
  branch: "M8 2.5 13.5 8 8 13.5 2.5 8z",
  loop: "M3.5 8a4.5 4.5 0 0 1 8-2.8 M12.5 8a4.5 4.5 0 0 1-8 2.8 M11.5 2.5v2.7H8.8 M4.5 13.5v-2.7h2.7",
  together: "M4.5 3v10 M8 3v10 M11.5 3v10",
  first: "M4 13.5V2.5 M4 3h8l-2 2.75L12 8.5H4",
  setv: "M4 6h8 M4 10h8",
  down: "M8 3v9 M4.5 8.5 8 12l3.5-3.5",
  up: "M8 13V4 M4.5 7.5 8 4l3.5 3.5",
};

export type IconName = keyof typeof paths;

export function Icon({
  name,
  className,
  ...props
}: ComponentPropsWithRef<"svg"> & { readonly name: IconName }) {
  return (
    <svg
      {...props}
      className={["ui-editor-icon", className].filter(Boolean).join(" ")}
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
      data-fill={
        name === "play" || name === "prev" || name === "next" ? "" : undefined
      }
    >
      <path d={paths[name]} />
    </svg>
  );
}
