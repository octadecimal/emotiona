import { Ajv2020 } from "ajv/dist/2020.js";
import v1Schema from "../../../docs/solar-ridge/service/schema.json" with { type: "json" };
import v2Schema from "../../../docs/symbol-model/v2/schema.json" with { type: "json" };
import type { SymbolBundle, SymbolReplayResult } from "../src/symbols/files";
import type { SymbolRun, SymbolRunSpec } from "../src/symbols/types";

// Playwright loads ESM through Node, which requires the extension on AJV's entry.
const ajv = new Ajv2020({ strict: true, ownProperties: true });
ajv.addSchema(v1Schema).addSchema(v2Schema);

interface StudyPayloads {
  Bundle: SymbolBundle;
  ReplayResult: SymbolReplayResult;
  RunSpec: SymbolRunSpec;
  Run: SymbolRun;
  SwapResult: Pick<SymbolBundle, "fingerprint" | "shuffledSeeds">;
}

export function studyPayload<T extends keyof StudyPayloads>(
  name: T,
  value: unknown,
): StudyPayloads[T] {
  const check = ajv.getSchema<StudyPayloads[T]>(
    `${v2Schema.$id}#/$defs/${name}`,
  );
  if (!check || "$async" in check) throw new Error(`Unknown schema ${name}.`);
  if (!check(value)) {
    throw new Error(
      `Invalid ${name} from the study: ${ajv.errorsText(check.errors)}`,
    );
  }
  return value;
}
