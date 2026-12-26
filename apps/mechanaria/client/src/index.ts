import pocketLines from "mechanaria-pocket-lines/game.json" with { type: "json" };
import { openGame } from "./open-game.ts";

export const game = await openGame(document, pocketLines);
