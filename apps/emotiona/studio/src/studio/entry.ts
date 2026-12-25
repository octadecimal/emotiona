import { validGameId } from "../games/ids";

export const linesStudioPath = "/studio/1";

export function linkedGame(pathname: string) {
  const id = pathname.startsWith("/games/") ? pathname.slice(7) : null;
  return validGameId(id) ? id : null;
}
