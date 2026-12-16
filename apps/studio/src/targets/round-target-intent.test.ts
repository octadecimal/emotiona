import { expect, test } from "vitest";
import { readRecord } from "../games/client";
import { decodeLinesDraft } from "../studio-preview/lines-draft";
import { orchardLines } from "../studio-preview/lines-starter";
import {
  encodeEditor,
  revisionDefinition,
} from "../studio-preview/revision-client";
import { fraction } from "./allocation-fraction";
import { changeMixSeeds } from "./live-mix";
import { decodeRoundTargets } from "./round-target-intent";

const requests = decodeRoundTargets([
  {
    label: "Free Spins entry chance · 1/150",
    constraints: [
      { metric: "visits", relation: "=", value: fraction(1n, 150n) },
    ],
  },
]);

test("round target intent changes only target identity and survives compatible edits", async () => {
  const draft = decodeLinesDraft(orchardLines);
  const { targetHash: beforeHash, ...before } = readRecord(
    JSON.parse(await revisionDefinition(draft)),
  );
  const applied = decodeLinesDraft({
    ...draft,
    targets: { ...draft.targets, roundTargets: requests },
  });
  const { targetHash: afterHash, ...after } = readRecord(
    JSON.parse(await revisionDefinition(applied)),
  );
  expect(beforeHash).toMatch(/^[0-9a-f]{64}$/u);
  expect(afterHash).toMatch(/^[0-9a-f]{64}$/u);
  expect(afterHash).not.toBe(beforeHash);
  expect(after).toEqual(before);
  expect(applied.targets.roundTargets).toEqual(requests);
  expect(encodeEditor(applied)).toContain('"denominator":{"integer":"150"}');
  expect(encodeEditor(applied)).not.toContain('"seed"');

  const edited = changeMixSeeds(applied.targets, 1, 10);
  expect(
    decodeLinesDraft({ ...applied, targets: edited }).targets.roundTargets,
  ).toEqual(requests);
  expect(
    await revisionDefinition(
      decodeLinesDraft({
        ...draft,
        targets: { ...draft.targets, roundTargets: [] },
      }),
    ),
  ).toEqual(await revisionDefinition(draft));
});

test("rejects malformed saved partition intent and evidence fields", () => {
  expect(() =>
    decodeRoundTargets([
      {
        label: "Bad chance",
        constraints: [
          {
            metric: "visits",
            relation: "=",
            value: fraction(2n),
          },
        ],
      },
    ]),
  ).toThrow("Round chance");
  expect(() =>
    decodeRoundTargets([
      {
        label: "Seed evidence",
        constraints: requests[0]?.constraints,
        seed: "3",
      },
    ]),
  ).toThrow();
});
