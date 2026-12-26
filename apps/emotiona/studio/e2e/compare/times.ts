/** What the page's clock says, and what the server's recent times become. */
export const fixedTime = new Date("2030-01-15T12:00:00Z");

/** Times this close to the real time were set during the run. */
const recent = 2 * 86_400_000;
const hour = 3_600_000;

/**
 * Studio takes the server's time from this header, to count down to an expiry.
 * Left real, it would be years away from the page's clock.
 */
export function pinDate(
  headers: Readonly<Record<string, string>>,
): Record<string, string> {
  return "date" in headers
    ? { ...headers, date: fixedTime.toUTCString() }
    : { ...headers };
}

/**
 * Replaces the times a JSON reply took from the server's clock, which differs
 * between two runs. Each keeps its distance from now in whole hours, so that
 * "expires in a day" stays a day.
 */
export function pinTimes(json: string, now: number): string {
  const pin = (time: number) =>
    fixedTime.getTime() + Math.round((time - now) / hour) * hour;
  return (
    json
      // The Operations server starts separately for every shot.
      .replace(
        /("uptimeSeconds"\s*:\s*)\d+/gu,
        (_value, key: string) => `${key}0`,
      )
      // The completed search shows the worker's measured throughput.
      .replace(
        /("roundsPerSecond"\s*:\s*)\d+/gu,
        (_value, key: string) => `${key}1000000`,
      )
      // Unix seconds or milliseconds, as a whole value.
      .replace(/(?<=[:[,]\s*)(?:\d{13}|\d{10})(?=\s*[,}\]])/gu, (found) => {
        const scale = found.length === 10 ? 1000 : 1;
        const time = Number(found) * scale;
        return Math.abs(time - now) < recent
          ? String(pin(time) / scale)
          : found;
      })
      .replace(/(?<=")\d{4}-\d\d-\d\dT[\d:.]+Z(?=")/gu, (found) => {
        const time = Date.parse(found);
        return Math.abs(time - now) < recent
          ? new Date(pin(time)).toISOString()
          : found;
      })
  );
}
