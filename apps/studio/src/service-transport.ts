import { reportUnauthenticated } from "./auth/client";
import type { SymbolServicePath } from "./symbols/client";
import type { ServicePath } from "./targets/service";

export async function sendStudioRequest(
  path:
    | ServicePath
    | SymbolServicePath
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
