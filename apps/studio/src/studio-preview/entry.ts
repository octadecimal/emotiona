export const legacyStudioPath = "/studio/0";
export const linesStudioPath = "/studio/1";

export function studioDraftUrl(gameId: string) {
  return `${linesStudioPath}?studio-draft=${encodeURIComponent(gameId)}`;
}

export function linesEntry(pathname: string, search: string) {
  if (pathname === linesStudioPath) return true;
  if (pathname !== "/" && pathname !== legacyStudioPath) return false;
  const params = new URLSearchParams(search);
  return (
    params.has("studio-draft") ||
    params.has("studio-share") ||
    (pathname === "/" &&
      import.meta.env.VITE_STUDIO_DEFAULT !== "0" &&
      !params.has("studio-preview"))
  );
}
