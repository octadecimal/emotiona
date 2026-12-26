import { z } from "zod";

/** A whole number of minor units, as in `"250"`. */
export const moneySchema = z.string().regex(/^(0|[1-9][0-9]*)$/);

/** Money that is more than nothing, as a bet is. */
export const betSchema = z.string().regex(/^[1-9][0-9]*$/);
