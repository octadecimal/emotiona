import { readFile } from "node:fs/promises";
import { join } from "node:path";

export type Side = "base" | "head";

/** One picture each version must have. */
export interface Shot {
  readonly screen: string;
  readonly width: number;
}

export type Result = Shot &
  (
    | { readonly outcome: "same" | "different" }
    | { readonly outcome: "failed"; readonly reason: string }
  );

export const shotName = ({ screen, width }: Shot) => `${screen}@${width}`;

export const pictureFile = (side: Side, shot: Shot) =>
  `${side}/${shotName(shot)}.png`;

async function readHeights(folder: string, side: Side, shot: Shot) {
  try {
    return await readFile(
      join(folder, pictureFile(side, shot).replace(/\.png$/u, ".height.json")),
      "utf8",
    );
  } catch (error) {
    // Earlier runs and desktop captures have no height record.
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return undefined;
    throw error;
  }
}

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]);

export function pngSize(picture: Buffer) {
  if (picture.length < 24 || !picture.subarray(0, 8).equals(pngSignature))
    return undefined;
  return { width: picture.readUInt32BE(16), height: picture.readUInt32BE(20) };
}

async function readPicture(folder: string, side: Side, shot: Shot) {
  let picture: Buffer;
  try {
    picture = await readFile(join(folder, pictureFile(side, shot)));
  } catch {
    return `the ${side} picture is missing`;
  }
  const size = pngSize(picture);
  if (!size) return `the ${side} picture is not a PNG`;
  if (size.width !== shot.width)
    return `the ${side} picture is ${size.width}px wide, not ${shot.width}px`;
  return picture;
}

/**
 * Judges every expected shot, never just the files that happen to exist. There
 * is no tolerance: the two PNG files must be equal byte for byte.
 */
export function judge(
  folder: string,
  shots: readonly Shot[],
  failures: ReadonlyMap<string, string>,
): Promise<Result[]> {
  return Promise.all(
    shots.map(async (shot): Promise<Result> => {
      const failure = failures.get(shotName(shot));
      if (failure) return { ...shot, outcome: "failed", reason: failure };
      const base = await readPicture(folder, "base", shot);
      const head = await readPicture(folder, "head", shot);
      if (typeof base === "string")
        return { ...shot, outcome: "failed", reason: base };
      if (typeof head === "string")
        return { ...shot, outcome: "failed", reason: head };
      const [baseHeight, headHeight] = await Promise.all([
        readHeights(folder, "base", shot),
        readHeights(folder, "head", shot),
      ]);
      return {
        ...shot,
        outcome:
          base.equals(head) && baseHeight === headHeight ? "same" : "different",
      };
    }),
  );
}

/** 0 only for a full run without a difference. */
export function exitCode(results: readonly Result[], partial: boolean) {
  if (!results.length || results.some(({ outcome }) => outcome === "failed"))
    return 2;
  if (results.some(({ outcome }) => outcome === "different")) return 1;
  return partial ? 3 : 0;
}

export function summarize(
  results: readonly Result[],
  only: readonly string[] | undefined,
): string[] {
  const lines = results.flatMap((result) => {
    if ("reason" in result)
      return [`FAILED    ${shotName(result)}: ${result.reason}`];
    return result.outcome === "same" ? [] : [`DIFFERENT ${shotName(result)}`];
  });
  const different = results.filter((r) => r.outcome === "different").length;
  const failed = results.filter((r) => r.outcome === "failed").length;
  const verdict =
    failed || !results.length
      ? `${failed} of ${results.length} pictures failed, ${different} differ`
      : different
        ? `${different} of ${results.length} pictures differ`
        : `no difference in ${only ? "the " : ""}${results.length} pictures${only ? ` of ${only.join(", ")}` : ""}`;
  lines.push(
    `${only ? "PARTIAL RUN, NOT A FULL PASS" : "FULL RUN"}: ${verdict}.`,
  );
  return lines;
}
