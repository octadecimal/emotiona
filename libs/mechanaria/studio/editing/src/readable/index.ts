/** A value that says when it changes. */
export interface Readable<Value> {
  /** The same object until something changes. */
  read(): Value;
  subscribe(listener: () => void): () => void;
}
