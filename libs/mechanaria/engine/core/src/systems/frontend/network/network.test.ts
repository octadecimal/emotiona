import { expect, it } from "vitest";
import { systemDescriptorSchema } from "../../../contract/index.ts";
import { samplesIn } from "../../../document/samples.test-support.ts";
import { createStandInNetwork, network } from "./index.ts";

it("uses its own descriptor as its sample", () => {
  const sample = samplesIn("valid/frontend/systems").find(
    ({ name }) => name === "network",
  );
  expect(systemDescriptorSchema.parse(sample?.json)).toEqual(
    network.descriptor,
  );
});

it("passes on the bet at once, and then says that the round came", async () => {
  const heard: string[] = [];
  const { running } = createStandInNetwork((bet) => void heard.push(bet));
  running.listen((event) => heard.push(event));
  const asked = running.call("requestRound", { bet: "200" });
  expect(heard).toEqual(["200"]);
  await asked;
  expect(heard).toEqual(["200", "roundReceived"]);
});
