export interface SceneCard<Id extends string = string> {
  readonly id: Id;
  readonly view: string;
  readonly title: string;
  readonly text: string;
  readonly next: string;
  readonly targets: readonly string[];
  readonly details?: readonly {
    readonly view: string;
    readonly title: string;
    readonly text: string;
    readonly next: string;
  }[];
}

export interface TourScene<Id extends string = string> {
  readonly root: () => HTMLElement | null;
  readonly prepare: (
    id: Id,
    targetIndex: number,
    signal: AbortSignal,
    retrying: boolean,
  ) => Promise<void>;
  readonly exit: () => void;
}
