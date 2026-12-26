import {
  createRunning,
  defineModule,
  type ModuleLibrary,
} from "mechanaria-engine-core/contract";
import { random } from "mechanaria-engine-core/systems/backend/random";
import descriptor from "./descriptor.json" with { type: "json" };
import type { MathPackage } from "./math-package.ts";

export {
  acceptArchive,
  mustPayWholeUnits,
  readMathPackage,
  type MathPackage,
} from "./math-package.ts";

/** The library that picks from one package. An app reads the package once, at start. */
export function createRoundPicker(
  math: Pick<MathPackage, "pick">,
): ModuleLibrary {
  return defineModule(descriptor, (context, descriptor) => {
    const source = context.system(random);
    const bytes = (length: number) => source.bytes(length);
    return createRunning(descriptor, (announce) => ({
      triggers: {
        pick() {
          try {
            return { outcome: "done", recorded: math.pick(bytes) };
          } catch (failure) {
            // Not a failure of the trigger, because the bet has to be given back.
            const reason =
              failure instanceof Error ? failure.message : String(failure);
            announce("failed", { reason });
            return { outcome: "failed" };
          }
        },
      },
    }));
  });
}
