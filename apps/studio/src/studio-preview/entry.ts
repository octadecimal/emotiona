import { validGameId } from "../targets/service";

export const linesStudioPath = "/studio/1";

export function studioDraftUrl(gameId: string) {
  return `${linesStudioPath}?studio-draft=${encodeURIComponent(gameId)}`;
}

export function linkedGame(pathname: string) {
  const id = pathname.startsWith("/games/") ? pathname.slice(7) : null;
  return validGameId(id) ? id : null;
}
