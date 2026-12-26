import { expect, it } from "vitest";
import {
  systemDescriptorSchema,
  type Data,
  type Json,
} from "../../../contract/index.ts";
import { samplesIn } from "../../../document/samples.test-support.ts";
import { createHttpRequest, http, type PlayerRequest } from "./index.ts";

it("uses its own descriptor as its sample", () => {
  const sample = samplesIn("valid/backend/systems").find(
    ({ name }) => name === "http",
  );
  expect(systemDescriptorSchema.parse(sample?.json)).toEqual(http.descriptor);
});

const sessionId = "s".repeat(32);
it.each<readonly [PlayerRequest, string, Data]>([
  [{ for: "session", message: {} }, "sessionRequested", {}],
  [
    { for: "session", message: { sessionId } },
    "sessionRequested",
    { id: sessionId },
  ],
  [
    { for: "spin", message: { sessionId, requestId: "request-1", bet: "10" } },
    "spinRequested",
    { id: sessionId, request: "request-1", bet: "10" },
  ],
])("announces %o", (asked, event, data) => {
  const request = createHttpRequest(asked, () => {});
  const heard: unknown[] = [];
  request.running.listen((...said) => heard.push(said));
  request.announce();
  expect(heard).toEqual([[event, data]]);
});

it("takes one answer", async () => {
  const sent: Json[] = [];
  const { running } = createHttpRequest(
    { for: "session", message: {} },
    (body) => sent.push(body),
  );
  await running.call("answer", { body: { balance: "1" } });
  await expect(running.call("answer", { body: null })).rejects.toThrow(
    "has its answer",
  );
  expect(sent).toEqual([{ balance: "1" }]);
});
