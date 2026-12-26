/** Browser storage is optional, including on reads and deletes. */
export function browserStorage(
  key: string,
  value?: string | null,
  tab = false,
): string | null {
  try {
    const storage = tab ? sessionStorage : localStorage;
    if (value === null) storage.removeItem(key);
    else if (value !== undefined) storage.setItem(key, value);
    return storage.getItem(key);
  } catch {
    return null;
  }
}
