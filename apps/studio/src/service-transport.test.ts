import { afterEach, describe, expect, it, vi } from "vitest";
import { onUnauthenticated } from "./auth/client";
import { sendStudioRequest } from "./service-transport";

afterEach(() => vi.unstubAllGlobals());

async function send(status: number, abort = false) {
  const controller = new AbortController();
  const fetch = vi.fn(() => {
    if (abort) controller.abort();
    return Promise.resolve(new Response(null, { status }));
  });
  vi.stubGlobal("fetch", fetch);
  const signedOut = vi.fn();
  const stop = onUnauthenticated(signedOut);
  const response = await sendStudioRequest(
    "/api/studio/feature-test",
    "{}",
    controller.signal,
  ).finally(stop);
  expect(fetch).toHaveBeenCalledWith(
    "/api/studio/feature-test",
    expect.objectContaining({ method: "POST", body: "{}" }),
  );
  return { response, signedOut };
}

describe("sendStudioRequest", () => {
  it("reports an expired session and still returns the response", async () => {
    const { response, signedOut } = await send(401);
    expect(response.status).toBe(401);
    expect(signedOut).toHaveBeenCalledTimes(1);
  });

  it("stays quiet on success and after the caller cancels", async () => {
    expect((await send(200)).signedOut).not.toHaveBeenCalled();
    expect((await send(401, true)).signedOut).not.toHaveBeenCalled();
  });
});
