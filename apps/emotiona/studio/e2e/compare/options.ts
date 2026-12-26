export type CompareOptions =
  | {
      readonly kind: "compare";
      readonly base: string;
      readonly head: string;
      /** The screens to run, or undefined for all of them. */
      readonly only: readonly string[] | undefined;
    }
  | { readonly kind: "recheck"; readonly folder: string };

export const usage = `Usage:
  nx run emotiona-studio:compare -- <base commit> <head commit> [--only=<screen>,<screen>]
  nx run emotiona-studio:compare -- --recheck <run folder>`;

export function parseCompareArgs(
  args: readonly string[],
  screens: readonly string[],
): CompareOptions {
  const fail = (reason: string) => new Error(`${reason}\n${usage}`);
  const commits: string[] = [];
  let only: string[] | undefined;
  let folder: string | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    const [flag, inline] = arg.split(/=(.*)/su, 2);
    if (flag === "--only" || flag === "--recheck") {
      const value = inline ?? args[(index += 1)];
      if (!value) throw fail(`${flag} needs a value`);
      if (flag === "--recheck") folder = value;
      else only = value.split(",");
    } else if (arg.startsWith("-")) throw fail(`Unknown option ${arg}`);
    else commits.push(arg);
  }
  if (folder !== undefined) {
    if (commits.length || only) throw fail("--recheck takes nothing else");
    return { kind: "recheck", folder };
  }
  const unknown = only?.filter((name) => !screens.includes(name));
  if (unknown?.length)
    throw fail(
      `Unknown screen ${unknown.join(", ")}. Screens: ${screens.join(", ")}`,
    );
  const [base, head, ...rest] = commits;
  if (!base || !head || rest.length) throw fail("Name exactly two commits");
  return { kind: "compare", base, head, only };
}
