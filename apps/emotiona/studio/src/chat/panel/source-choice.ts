// Which source the person chose, when the account has more than one. It is kept
// on the device, because a reload must not switch it back. It is the only thing
// about a source that the browser stores.

export type SourceName = "subscription" | "openrouter";

const key = "emotiona.chat.source";

/** For a browser that blocks storage, and until the page is left. */
let latest: SourceName | null = null;

const read = (value: string | null) =>
  value === "subscription" || value === "openrouter" ? value : null;

export function rememberedSource(): SourceName | null {
  if (latest) return latest;
  try {
    return read(window.localStorage.getItem(key));
  } catch {
    return null;
  }
}

export function rememberSource(source: SourceName) {
  latest = source;
  try {
    window.localStorage.setItem(key, source);
  } catch {
    // Blocked storage: the choice lasts until the page is left.
  }
}
