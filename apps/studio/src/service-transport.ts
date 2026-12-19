import { reportUnauthenticated } from "./auth/client";

export async function sendStudioRequest(
  path:
    | "/api/studio/lines-feasibility"
    | "/api/studio/lines-scenario"
    | "/api/studio/seeded-round"
    | "/api/studio/feature-test"
    | "/api/studio/playtest/natural",
  body: string,
  signal: AbortSignal,
): Promise<Response> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal,
  });
  if (response.status === 401 && !signal.aborted) reportUnauthenticated();
  return response;
}
