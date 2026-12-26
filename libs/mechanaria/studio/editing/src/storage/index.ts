import type { Json } from "mechanaria-engine-core/contract";

export type Saved =
  | { readonly saved: true; readonly version: string }
  | {
      readonly saved: false;
      readonly why: "changed-on-disk" | "refused";
      readonly message: string;
    };

/** Where the game's file is. */
export interface Storage {
  /** `version` is a hash of the file as read. */
  open(): Promise<{ readonly document: Json; readonly version: string }>;
  save(document: Json, version: string): Promise<Saved>;
}
