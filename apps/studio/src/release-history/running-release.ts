import { readStampedRelease } from "./snapshot";

export const { kind: runningBuildKind, snapshot: runningRelease } =
  readStampedRelease(document);
