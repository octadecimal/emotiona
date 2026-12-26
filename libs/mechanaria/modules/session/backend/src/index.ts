import { defineModule } from "mechanaria-engine-core/contract";
import descriptor from "./descriptor.json" with { type: "json" };
import { createSession } from "./session.ts";

export const session = defineModule(descriptor, createSession);
