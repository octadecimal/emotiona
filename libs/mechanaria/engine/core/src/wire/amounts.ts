import { z } from "zod";

export { moneySchema } from "../contract/index.ts";

/** Money that is more than nothing, as a bet is. */
export const betSchema = z.string().regex(/^[1-9][0-9]*$/);
