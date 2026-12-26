import { defineModule } from "mechanaria-engine-core/contract";
import descriptor from "./descriptor.json" with { type: "json" };
import { createRoundStore } from "./round-store.ts";

export const roundStore = defineModule(descriptor, createRoundStore);
