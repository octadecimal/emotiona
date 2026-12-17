import { linkedGame } from "../games/use-saved-games";

export const legacyStudioPath = "/studio/0";
export const linesStudioPath = "/studio/1";

export function studioDraftUrl(gameId: string) {
  return `${linesStudioPath}?studio-draft=${encodeURIComponent(gameId)}`;
}

export function linesEntry(pathname: string, search: string) {
  if (!linkedGame(pathname)) return true;
  const params = new URLSearchParams(search);
  return params.has("studio-draft") || params.has("studio-share");
}
