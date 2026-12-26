import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const source = join(import.meta.dirname, "..");

/** Files whose overlays close with Back or Forward without `useDismissable`. */
const elsewhere: Readonly<Record<string, string>> = {
  "accounts/accounts-page.tsx": "Unmounts with the account page",
  "accounts/inspector.tsx": "Unmounts with the account page",
  "release-history/release-update.tsx": "Must stay until Studio reloads",
  "release-history/release-version.tsx": "Unmounts with the menu that holds it",
  "stage-kit/preferences-menu.tsx": "The shell closes it",
  "studio/new-game.tsx": "Unmounts with Home, and the host closes it",
  "studio/saved-history/saved-chooser.tsx": "Unmounts with Home",
  "studio/saved-history/share-frame.tsx": "Its owners close it",
  "studio/shell/account-menu.tsx": "The shell closes it",
  "studio/shell/draft-menu.tsx": "The shell closes it",
  "studio/shell/inspector.tsx":
    "The shell closes it, or holds Back for an unapplied edit",
  "studio/shell/jump-palette.tsx": "The shell closes it",
  "studio/workflow-help.tsx": "The shell closes it",
};

it("closes every dialog and popover over a draft on Back or Forward", () => {
  const files = readdirSync(source, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".tsx") && !file.endsWith(".test.tsx"));
  const open = files.filter((file) =>
    /<(?:(?:Dialog|AlertDialog|Popover)\.Root|SharedDialog)\b/u.test(
      readFileSync(join(source, file), "utf8"),
    ),
  );
  // Without this the check below would pass on nothing.
  expect(open.length).toBeGreaterThan(15);
  const unhandled = open.filter(
    (file) =>
      !readFileSync(join(source, file), "utf8").includes("useDismissable("),
  );
  expect(unhandled.sort()).toEqual(Object.keys(elsewhere).sort());
});
