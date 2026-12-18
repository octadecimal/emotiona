import type { OwnerGame, PublicGame } from "../../games/client";
import {
  createFixedDraft,
  encodeFixedDraft,
  FIXED_MODEL,
} from "../../games/fixed-draft";
import { fileExamples, keepingTitle, referenceFingerprints } from "./files";
import type { FileKind } from "./files";

// Illustrative response snapshots. Nothing here uses a real account or ID.
const time = 1_795_000_000;
const exampleGame = {
  gameId: "668ddfac-c9c5-4042-9a70-1ea510064999",
  title: keepingTitle,
  owner: "example-owner",
};

function exampleRun(kind: FileKind, ordinal: number, runId: string) {
  const { spec, run } = fileExamples[kind];
  const passed = kind === "pool";
  return {
    runId,
    ordinal,
    kind,
    availability: "available" as const,
    schemaVersion: 1,
    engineVersion: 1,
    fingerprint: referenceFingerprints[kind],
    summary: {
      poolSize: spec.poolSize,
      retained: run.retained.n,
      missingSeeds: spec.poolSize - run.retained.n,
      drawBudget: spec.budget,
      swapCount: 0,
      checks: {
        rtp: passed,
        hitRate: passed,
        volatility: passed,
        poolSize: passed,
        quotas: passed,
      },
    },
  };
}

const diagnostic = {
  ...exampleRun("diagnostic", 1, "bdfae57a-559b-41ad-8a23-4a9f6ae61628"),
  origin: "generated" as const,
  sourceRunId: null,
};
const pool = {
  ...exampleRun("pool", 2, "c2de2782-95d1-4716-bf1d-698d483896c1"),
  origin: "variant" as const,
  sourceRunId: diagnostic.runId,
};

const draft = encodeFixedDraft(
  createFixedDraft({
    ...fileExamples.pool.spec,
    budget: 125_000,
  }),
);

const owner = {
  ...exampleGame,
  access: "owner",
  createdAt: time,
  savedAt: time + 600,
  contentRevision: 5,
  visibility: "private",
  visibilityRevision: 1,
  archivedAt: null,
  hasStudioDraft: false,
  lastOpenedAt: time + 600,
  working: {
    activeModel: FIXED_MODEL,
    view: "targets",
    selectedRunId: pool.runId,
    drafts: { [FIXED_MODEL]: draft },
  },
} satisfies OwnerGame;

const reader = {
  ...exampleGame,
  access: "public",
  publicChangedAt: time + 800,
  publicRevision: 2,
  lastOpenedAt: time + 850,
  readerRunId: pool.runId,
} satisfies PublicGame;

const publicOwner = {
  ...owner,
  visibility: "public",
  visibilityRevision: 2,
} satisfies OwnerGame;

export type ExampleRun = typeof diagnostic | typeof pool;

export function privateCopyExample(run: ExampleRun) {
  const copiedRun = {
    ...run,
    runId: "f083ae23-adb9-4765-b0d2-19633e74db26",
    ordinal: 1,
    origin: "copied" as const,
    sourceRunId: null,
  };
  const game = {
    ...owner,
    gameId: "d5055509-f532-45fd-9166-b69264ea0fa6",
    owner: "example-reader",
    contentRevision: 2,
    createdAt: time + 900,
    savedAt: time + 900,
    lastOpenedAt: null,
    working: {
      activeModel: FIXED_MODEL,
      view: "run",
      selectedRunId: copiedRun.runId,
      drafts: {},
    },
  } satisfies OwnerGame;
  return {
    game,
    history: {
      gameId: game.gameId,
      revision: game.contentRevision,
      runs: [copiedRun],
      nextOrdinal: null,
    },
  };
}

export const savedExamples = {
  owner,
  publicOwner,
  reader,
  draft,
  ownerRuns: {
    gameId: owner.gameId,
    revision: owner.contentRevision,
    runs: [diagnostic, pool],
    nextOrdinal: null,
  },
  readerRuns: {
    gameId: reader.gameId,
    revision: reader.publicRevision,
    runs: [diagnostic, pool],
    nextOrdinal: null,
  },
};
