import { localD1 } from "./local-database.ts";

localD1(["migrations", "apply"]);
console.log("Local database is up to date.");
