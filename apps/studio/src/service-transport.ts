import { reportUnauthenticated } from "./auth/client";
import type { ServiceTransport } from "./targets/service";

export const sendStudioRequest: ServiceTransport = async (
  path,
  body,
  signal,
) => {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal,
  });
  if (response.status === 401 && !signal.aborted) reportUnauthenticated();
  return response;
};
